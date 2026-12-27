import { registered } from '../geo/registration.js'
import { withAerial } from '../geo/aerial.js'
import { permitted, removeImagery } from '../geo/releases.js'
import { validateFacts } from './facts.js'
import { openDB } from 'idb'
import { clearTelemetry } from './telemetry.js'
import { captureLine, comparisonKey, digest, rulesetKey, seal, setupKey, verify } from './revision.js'

let dbPromise
function storage() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      let abandoned = false
      const reset = () => {
        dbPromise = null
      }
      openDB('relate-rally', 2, {
        upgrade(db, old) {
          if (!old)
            for (const store of ['courses', 'catalog', 'records'])
              db.createObjectStore(store, { keyPath: 'id' })
          if (old < 2) db.createObjectStore('assets')
        },
        blocked() {
          abandoned = true
          reject(new Error('Close older game tabs to upgrade course storage.'))
        },
        blocking(_, __, event) {
          event.target.close()
          reset()
        },
        terminated: reset,
      }).then((db) => (abandoned ? db.close() : resolve(db)), reject)
    }).catch((error) => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

async function encodeImage(imagery) {
  if (!imagery?.canvas) return imagery
  const { canvas, ...metadata } = imagery
  const image = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not save course imagery'))),
      'image/webp',
      0.9,
    ),
  )
  return { ...metadata, image }
}

export function storageEstimate(course) {
  const { terrain, imagery, aerial } = course
  return (
    (terrain?.data?.byteLength ?? 0) +
    (terrain?.tiles?.data?.byteLength ?? 0) +
    (terrain?.tiles?.table?.byteLength ?? 0) +
    (aerial?.canvas ? aerial.canvas.width * aerial.canvas.height * 4 : (aerial?.image?.size ?? 0)) +
    (imagery?.canvas ? imagery.canvas.width * imagery.canvas.height * 4 : (imagery?.image?.size ?? 0))
  )
}

// Encoding and hashing must complete before the first IDB write. Assets,
// manifest and small catalog row then share one transaction and its rollback.
async function prepare(input) {
  const { manifest: old, ...course } = input
  course.imagery = await encodeImage(input.imagery)
  if (input.aerial) course.aerial = { ...(await encodeImage(input.aerial)) }
  course.frozen = await captureLine(course)
  const assets = {},
    chunks = new Map()
  async function separate(name, row, key) {
    const value = row?.[key]
    if (!value) return
    const id = name + ':' + value.constructor.name + ':' + (await digest(value))
    assets[name] = id
    chunks.set(id, value)
    delete row[key]
  }
  if (course.terrain) course.terrain = { ...course.terrain }
  if (course.terrain?.tiles) course.terrain.tiles = { ...course.terrain.tiles }
  if (course.imagery) course.imagery = { ...course.imagery }
  await Promise.all([
    separate('grid', course.terrain, 'data'),
    separate('tiles', course.terrain?.tiles, 'data'),
    separate('index', course.terrain?.tiles, 'table'),
    separate('image', course.imagery, 'image'),
    separate('aerial', course.aerial, 'image'),
  ])
  const manifest = await seal(course, Object.fromEntries(Object.entries(assets).sort()))
  return { payload: { ...course, manifest }, chunks }
}

const stores = ['catalog', 'courses', 'assets']
async function write(names, update) {
  const tx = (await storage()).transaction(names, 'readwrite')
  try {
    const result = await update(tx)
    await tx.done
    return result
  } catch (error) {
    try {
      tx.abort()
    } catch {}
    await tx.done.catch(() => {})
    throw error
  }
}

async function release(tx, prior, catalog, keep = []) {
  if (!prior?.assets?.length) return
  const used = new Set([...keep, ...catalog.filter((r) => r.id !== prior.id).flatMap((r) => r.assets ?? [])])
  for (const key of prior.assets) if (!used.has(key)) await tx.objectStore('assets').delete(key)
}

export async function saveCourse(course, carry = null) {
  const { id, name, surface, location, length, fictional } = course
  if (!id || !name) throw new Error('A saved course needs an ID and a name.')
  if (course.facts) {
    const spans = course.surfaceSpans?.length ? course.surfaceSpans : [{ surface, end: 1 }]
    validateFacts(course.facts, id, length, spans)
  }
  const { payload, chunks } = await prepare(course)
  const { manifest, frozen } = payload
  const comparison = comparisonKey(id, manifest)
  const assets = [...chunks.keys()]
  await write(carry ? [...stores, 'records'] : stores, async (tx) => {
    const catalog = tx.objectStore('catalog')
    const rows = await catalog.getAll()
    const prior = rows.find((r) => r.id === id)
    // An inspected copy can opt in to a compatible personal best. Never
    // alias the two records or copy coaching. Verify the live source in this transaction.
    if (carry && !prior && carry.id !== id && carry.copy === id && carry.physics === manifest.physics) {
      const original = rows.find((r) => r.id === carry.id)
      const key = comparisonKey(carry.id, manifest)
      if (original?.comparison === key) {
        const records = tx.objectStore('records')
        for (const handlingV2 of [false, true]) {
          const run = await records.get(rulesetKey(key, { handlingV2 }))
          if (run) await records.put({ ...run, id: rulesetKey(comparison, { handlingV2 }) })
        }
      }
    }
    const histories = [...new Set([...(prior?.histories ?? [id]), comparison])]
    await release(tx, prior, rows, assets)
    for (const [key, value] of chunks) await tx.objectStore('assets').put(value, key)
    await tx.objectStore('courses').put(payload)
    await catalog.put({
      id,
      name,
      surface,
      location,
      length,
      fictional,
      assets,
      comparison,
      histories,
      ...(course.corrections?.edits.length && { hasEdits: true }),
      updatedAt: Date.now(),
    })
  })
  return { ...course, manifest, frozen }
}

function withoutImage(course, source) {
  return source ? removeImagery(course, source.id, source.release) : { ...course, imagery: null }
}

export async function loadCourse(id) {
  const tx = (await storage()).transaction(stores)
  const course = await tx.objectStore('courses').get(id)
  if (!course) return null
  const row = await tx.objectStore('catalog').get(id)
  if (row?.comparison && row.comparison !== comparisonKey(id, course.manifest))
    throw new Error('Mismatched saved revision.')
  const refs = Object.entries(course.manifest?.assets ?? {})
  const values = await Promise.all(refs.map(([, key]) => tx.objectStore('assets').get(key)))
  await tx.done
  const imageSource = course.facts?.ledger?.records.find((r) => r.asset === 'imagery')
  if (course.manifest) {
    await verify(course)
    for (const [i, [name, key]] of refs.entries()) {
      const value = values[i]
      const [, type, sum] = key.split(':')
      if (!value || value.constructor.name !== type || (await digest(value, sum.split('-')[0])) !== sum) {
        if (name === 'aerial') {
          course.aerial = null
          continue
        }
        if (name === 'image') {
          course.imagery = null
          continue
        }
        throw new Error('Missing or damaged terrain asset.')
      }
      if (name === 'image') course.imagery.image = value
      else if (name === 'aerial') course.aerial.image = value
      else if (name === 'grid') course.terrain.data = value
      else if (name === 'tiles') course.terrain.tiles.data = value
      else if (name === 'index') course.terrain.tiles.table = value
    }
  }
  if (course.imagery?.image) course.imagery = await decodeImage(course.imagery)
  if (course.aerial?.image) course.aerial = await decodeImage(course.aerial)
  let result = course
  if (imageSource && (!course.imagery || !permitted(imageSource.id, 'cache')))
    result = withoutImage(course, imageSource)
  if (
    course.facts?.ledger?.records.some((r) => r.asset === 'aerial') &&
    (!result.imagery || !registered(course.aerial) || !permitted('summitOrtho', 'cache'))
  )
    result = withAerial(result, null)
  return result
}

async function decodeImage({ image, ...metadata }) {
  const bitmap = await globalThis.createImageBitmap?.(image).catch(() => null)
  if (!bitmap) return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    return { ...metadata, canvas }
  } catch {
    return null
  } finally {
    bitmap.close()
  }
}

// Read only the current revision and its saved line. Practice does not need
// sample grids, image blobs, old revisions or the personal record store.
export async function practiceCourses(id) {
  const db = await storage()
  if (id === undefined) {
    const rows = await db.getAll('catalog')
    return rows
      .filter((r) => r.comparison && r.comparison !== r.id)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 12)
      .map(({ id, comparison }) => ({ id, comparison }))
  }
  const course = await db.get('courses', id)
  if (!course?.manifest || !course.frozen) return null
  await verify(course)
  return course
}

export async function listCourses(settings) {
  const catalog = await (await storage()).getAll('catalog')
  catalog.sort((a, b) => b.updatedAt - a.updatedAt)
  return Promise.all(
    catalog.map(async ({ assets, histories, ...row }) => ({
      ...row,
      best: await getBest(rulesetKey(row.comparison ?? row.id, settings)),
    })),
  )
}

export async function deleteCourse(id) {
  if (id == null) throw new Error('A course ID is required.')
  const keys = await write([...stores, 'records'], async (tx) => {
    const catalog = tx.objectStore('catalog')
    const rows = await catalog.getAll()
    const prior = rows.find((r) => r.id === id)
    const keys = (prior?.histories ?? [id]).flatMap((key) => [key, rulesetKey(key, { handlingV2: true })])
    await release(tx, prior, rows)
    for (const key of keys) await tx.objectStore('records').delete(key)
    await tx.objectStore('courses').delete(id)
    await catalog.delete(id)
    return keys
  })
  for (const key of keys) {
    volatileRecords.delete(key)
    await clearTelemetry(key).catch(() => {})
  }
}

// Practice still works in private or sandboxed browsers without storage.
// Explicit course saves, in contrast, propagate errors so the UI can warn.
const volatileRecords = new Map()
export async function record(id) {
  try {
    const saved = await (await storage()).get('records', id)
    return mergePending(saved, volatileRecords.get(id))
  } catch {
    return volatileRecords.get(id)
  }
}

export async function getBest(id) {
  return (await record(id))?.seconds ?? null
}

// A failed write can leave a different fastest car in each store. Preserve
// both setup histories, but take the splits and setup from one winning run.
function mergePending(saved, pending) {
  if (!saved || !pending) return saved ?? pending
  const winner = saved.seconds <= pending.seconds ? saved : pending
  if (!pending.bySetup && !saved.bySetup) return winner
  const bySetup = { ...saved.bySetup }
  for (const [key, seconds] of Object.entries(pending.bySetup ?? {})) {
    bySetup[key] = Math.min(bySetup[key] ?? Infinity, seconds)
  }
  return { ...winner, bySetup }
}

function mergeRecord(old, run) {
  const winner = old && old.seconds <= run.seconds ? old : run
  const key = setupKey(run.setup)
  if (!key && !old?.bySetup) return winner
  const bySetup = { ...old?.bySetup }
  if (key && !(bySetup[key] <= run.seconds)) bySetup[key] = run.seconds
  else if (winner === old) return old
  return { ...winner, bySetup }
}

export async function saveRecord(run) {
  let old, pending
  try {
    // Two tabs can finish the same stage. Compare within the write transaction.
    await write(['records'], async (tx) => {
      const records = tx.objectStore('records')
      const saved = await records.get(run.id)
      pending = volatileRecords.get(run.id)
      old = mergePending(saved, pending)
      const merged = mergeRecord(old, run)
      if (merged !== saved) await records.put(merged)
    })
    if (volatileRecords.get(run.id) === pending) volatileRecords.delete(run.id)
  } catch {
    old = mergePending(old, volatileRecords.get(run.id))
    volatileRecords.set(run.id, mergeRecord(old, run))
  }
  return old && old.seconds <= run.seconds ? old : run
}
