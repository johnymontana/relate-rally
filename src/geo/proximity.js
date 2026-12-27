import { localModule, rasterModule, spatialModules } from '../graph/modules.js'
import { prepareBuildings } from './buildings.js'
import { sightGrid } from './sight.js'
// Keep one footprint per physical building and one distance per directed
// section. The old near array remains readable by earlier version 1 clients.
export function associate(buildings, count, rows) {
  const features = new Map(buildings.map((b) => [b.id, { ...b, near: [], distances: [] }]))
  for (const { section, building, distanceM } of rows.sort((a, b) => a.section - b.section)) {
    const b = features.get(building)
    const seq = Number(section)
    if (
      !b ||
      !Number.isInteger(seq) ||
      String(seq) !== section ||
      seq < 0 ||
      seq >= count ||
      b.near.at(-1) === seq ||
      !Number.isFinite(distanceM) ||
      distanceM < 0 ||
      distanceM > 100
    )
      throw new Error('Invalid building association')
    b.near.push(seq)
    b.distances.push(distanceM)
  }
  return Array.from(features.values()).filter((b) => b.near.length)
}

async function runJoin(geo, sections, buildings, signal, terrain, layers, pack) {
  const deadline = new AbortController()
  const abort = () => deadline.abort(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => deadline.abort(new Error('Building join timed out')), 15000)
  let worker
  try {
    const grid = sightGrid(geo, terrain, prepareBuildings(buildings))
    const [{ default: WorkerClass }, localWasm, spatial, rasterWasm] = await Promise.all([
      import('./footprints.worker.js?worker&inline'),
      localModule(deadline.signal),
      // Correction rechecks need only geometry. Full previews also project
      // places, overlay land cover and plan imagery against the route.
      pack && spatialModules(deadline.signal),
      grid && rasterModule(deadline.signal).catch(() => null),
    ])
    deadline.signal.throwIfAborted()
    const wasm = { localWasm, ...spatial }
    worker = new WorkerClass()
    return await new Promise((resolve, reject) => {
      deadline.signal.addEventListener('abort', () => reject(deadline.signal.reason), { once: true })
      worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data))
      worker.onerror = (event) => {
        event.preventDefault()
        reject(new Error(event.message || 'Building worker unavailable'))
      }
      worker.postMessage(
        { geo, sections, buildings, layers, wasm, pack, grid: rasterWasm && grid, rasterWasm },
        rasterWasm ? [grid.data.buffer] : [],
      )
    })
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
    worker?.terminate()
    deadline.abort()
  }
}

export async function refineBuildings(pilot, geo, buildings, signal, join = runJoin, terrain, layers) {
  signal.throwIfAborted()
  try {
    // Use the entire reviewed pack, including buildings missed by the corner test.
    const result = await join(geo, pilot.sections, buildings, signal, terrain, layers, {
      heights: pilot.heights,
      bounds: pilot.bounds,
      coverZones: pilot.coverZones,
    })
    const { rows, prepared, aerialTiles, ...spatial } = Array.isArray(result) ? { rows: result } : result
    signal.throwIfAborted()
    return {
      ...pilot,
      spatial,
      ...(aerialTiles?.length && { aerialTiles }),
      proximity: 'footprint',
      buildings: associate(prepared ?? buildings, pilot.sections.length, rows),
    }
  } catch (error) {
    signal.throwIfAborted()
    console.warn('Using approximate building proximity.', error)
    return { ...pilot, proximity: 'corners' }
  }
}

// Editing changes the section index or the actual footprint. Keep the saved
// height and parts, and replace all old association rows in a single pass.
export async function refreshDistances(geo, sections, buildings, signal) {
  const { rows, prepared } = await runJoin(geo, sections, buildings, signal)
  const current = buildings.map((b) => {
    const p = prepared.find((x) => x.id === b.id)
    if (!p) throw Error('Could not verify the edited footprint.')
    const { approaches, ...prior } = b
    return {
      ...prior,
      ...(p.approaches && { approaches: p.approaches }),
      ...(b.edited && { place: p.place, places: p.places }),
    }
  })
  const next = associate(current, sections.length, rows)
  if (next.length !== buildings.length) throw Error('A building is outside the reviewed road corridor.')
  return next
}
