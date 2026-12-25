import { permitted, removeImagery } from '../geo/releases.js'
import { validateFacts } from './facts.js'
import { openDB } from 'idb'
import { clearTelemetry } from './telemetry.js'

let dbPromise
function storage() {
  return (dbPromise ??= openDB('relate-rally', 1, {
    upgrade(db) {
      for (const store of ['courses', 'catalog', 'records']) {
        db.createObjectStore(store, { keyPath: 'id' })
      }
    },
  }))
}

// IndexedDB can't serialize a DOM canvas. Keep the georeferencing metadata
// alongside compressed pixels and restore a canvas usable as a Three.js texture.
async function encode(course) {
  const { imagery } = course
  if (!imagery?.canvas) return course
  const { canvas, ...metadata } = imagery
  const image = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not save course imagery'))),
      'image/webp',
      0.9,
    ),
  )
  return { ...course, imagery: { ...metadata, image } }
}

export async function saveCourse(course) {
  const { id, name, surface, location, length, fictional } = course
  if (!id || !name) throw new Error('A saved course needs an ID and a name.')
  if (course.facts) {
    const spans = course.surfaceSpans?.length ? course.surfaceSpans : [{ surface, end: 1 }]
    validateFacts(course.facts, id, length, spans)
  }
  const payload = await encode(course)
  const tx = (await storage()).transaction(['catalog', 'courses'], 'readwrite')
  await Promise.all([
    tx.objectStore('catalog').put({ id, name, surface, location, length, fictional, updatedAt: Date.now() }),
    tx.objectStore('courses').put(payload),
    tx.done,
  ])
}

export async function loadCourse(id) {
  const course = await (await storage()).get('courses', id)
  if (!course) return null
  const imageSource = course.facts?.ledger?.records.find((r) => r.asset === 'imagery')
  if (imageSource && !permitted(imageSource.id, 'cache'))
    return removeImagery(course, imageSource.id, imageSource.release)
  if (course.imagery?.image) {
    const { image, ...metadata } = course.imagery
    const bitmap = await createImageBitmap(image).catch(() => null)
    if (!bitmap)
      return imageSource
        ? removeImagery(course, imageSource.id, imageSource.release)
        : { ...course, imagery: null }
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    bitmap.close()
    course.imagery = { ...metadata, canvas }
  }
  return course
}

// Listing a garage of courses should never deserialize the elevation grids.
export async function listCourses() {
  const catalog = await (await storage()).getAll('catalog')
  catalog.sort((a, b) => b.updatedAt - a.updatedAt)
  return Promise.all(catalog.map(async (row) => ({ ...row, best: await getBest(row.id) })))
}

export async function deleteCourse(id) {
  if (id == null) throw new Error('A course ID is required.')
  const stores = ['catalog', 'courses', 'records']
  const tx = (await storage()).transaction(stores, 'readwrite')
  await Promise.all([...stores.map((name) => tx.objectStore(name).delete(id)), tx.done])
  volatileRecords.delete(id)
  // The independent coaching store may be blocked even after deleting the
  // course. Keep the explicit clear-history action available for retries.
  await clearTelemetry(id).catch(() => {})
}

// Practice still works in private or sandboxed browsers without storage.
// Explicit course saves, in contrast, propagate errors so the UI can warn.
const volatileRecords = new Map()
export async function record(id) {
  try {
    const saved = await (await storage()).get('records', id)
    const pending = volatileRecords.get(id)
    return pending && (!saved || pending.seconds < saved.seconds) ? pending : saved
  } catch {
    return volatileRecords.get(id)
  }
}

export async function getBest(id) {
  return (await record(id))?.seconds ?? null
}

export async function saveRecord(run) {
  try {
    // Two tabs can finish the same stage. Compare within the write transaction.
    const tx = (await storage()).transaction('records', 'readwrite')
    const old = await tx.store.get(run.id)
    if (!old || run.seconds < old.seconds) await tx.store.put(run)
    await tx.done
    volatileRecords.delete(run.id)
    return old && old.seconds <= run.seconds ? old : run
  } catch {
    const old = volatileRecords.get(run.id)
    if (old && old.seconds <= run.seconds) return old
    volatileRecords.set(run.id, run)
    return run
  }
}
