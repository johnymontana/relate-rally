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
  const [{ default: WorkerClass }, { default: engine }, { default: spatial }] = await Promise.all([
    import('./footprints.worker.js?worker&inline'),
    import('@relate/relate-wasm/relate_bg.wasm?url'),
    import('@johnymontana/spatially-relate/spatial.wasm?url'),
  ])
  const grid = sightGrid(geo, terrain, prepareBuildings(buildings))
  const raster = grid && (await import('@johnymontana/spatially-relate/raster.wasm?url').catch(() => null))
  const rasterWasm = raster && new URL(raster.default, document.baseURI).href
  signal.throwIfAborted()
  // Resolve against the page. Inline workers have a blob URL in both builds.
  const wasm = {
    relateWasm: new URL(engine, document.baseURI).href,
    spatialWasm: new URL(spatial, document.baseURI).href,
  }
  const worker = new WorkerClass()
  let abort, timer
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      timer = setTimeout(() => reject(new Error('Building join timed out')), 15000)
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
    worker.terminate()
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
    const { rows, prepared, ...spatial } = Array.isArray(result) ? { rows: result } : result
    signal.throwIfAborted()
    return {
      ...pilot,
      spatial,
      proximity: 'footprint',
      buildings: associate(prepared ?? buildings, pilot.sections.length, rows),
    }
  } catch (error) {
    signal.throwIfAborted()
    console.warn('Using approximate building proximity.', error)
    return { ...pilot, proximity: 'corners' }
  }
}
