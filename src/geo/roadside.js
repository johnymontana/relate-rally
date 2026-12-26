import { inventory } from './releases.js'
import { spatialModules } from '../graph/modules.js'
import { Road } from '../drive.js'
import { checkedBlob, pinned } from './region.js'
import { placeInfrastructure } from './infrastructure.js'
import { occupancy } from './occupancy.js'

// Three small reviewed clusters, expanded beyond the 120 m search distance.
// Keep all unrelated builds, including M70, off the worker and network path.
export function inInfrastructureArea(course) {
  return (
    course.pack?.version === pinned.version &&
    !course.fictional &&
    course.route.some(
      ([x, y]) =>
        (x >= 7.398 && x <= 7.412 && y >= 43.987 && y <= 43.995) ||
        (x >= 7.35 && x <= 7.355 && y >= 43.983 && y <= 43.987) ||
        (x >= 7.431 && x <= 7.437 && y >= 43.99 && y <= 44.003),
    )
  )
}

export async function roadside(course, geo, facts, signal) {
  if (!inInfrastructureArea(course)) return []
  const deadline = new AbortController()
  const cancel = () => deadline.abort(signal.reason)
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => deadline.abort(), 10000)
  let worker
  try {
    const response = await fetch('/geo/infrastructure.json', { signal: deadline.signal })
    if (!response.ok) throw Error('Roadside data unavailable')
    const blob = await checkedBlob('infrastructure', await response.blob())
    const { features } = JSON.parse(await blob.text())
    const [{ default: WorkerClass }, wasm] = await Promise.all([
      import('./footprints.worker.js?worker&inline'),
      spatialModules(deadline.signal),
    ])
    deadline.signal.throwIfAborted()
    worker = new WorkerClass()
    const items = await new Promise((resolve, reject) => {
      deadline.signal.addEventListener('abort', () => reject(deadline.signal.reason), { once: true })
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.items))
      worker.onerror = (e) => {
        e.preventDefault()
        reject(Error(e.message))
      }
      worker.postMessage({ wasm, geo, features })
    })
    const geography = {
      sections: facts.sections.map((s) => ({ ...s, start: s.start * facts.length })),
      branches: facts.branches,
      buildings: facts.buildings,
      structures: facts.structures?.map((s) => ({
        ...s,
        start: s.start * facts.length,
        end: s.end * facts.length,
      })),
    }
    const road = new Road({ points: geo.points, length: facts.length, geography }, course.surface)
    return placeInfrastructure(items, road, occupancy(road, geo))
  } catch {
    signal.throwIfAborted()
    course.infrastructureWarning = 'Mapped infrastructure unavailable · using generated safety barriers.'
    return []
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    worker?.terminate()
    deadline.abort()
  }
}

export async function attachRoadside(course, geo, facts, signal) {
  const items = await roadside(course, geo, facts, signal)
  if (!items.length) return
  facts.infrastructure = items
  if (items.some((f) => f.kind === 'pylon' || f.kind === 'aerialway_station'))
    try {
      facts.campCover = (await import('./camp-cover.json')).default
    } catch {
      course.infrastructureWarning = 'Vegetation unavailable · using estimated tree cover.'
    }
  const records = inventory({ infrastructure: items, campCover: facts.campCover }, null, pinned).records
  facts.ledger.records.push(...records.filter((r) => r.field === 'Infrastructure' || r.asset === 'campCover'))
}
