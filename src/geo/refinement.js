import { project } from '../drive.js'
import { digest } from '../graph/revision.js'
import { rasterModule } from '../graph/modules.js'
import { adaptive, metrics } from './profile-fit.js'
import { profileGrid } from './profile-grid.js'

async function workerFit(geo, grid, signal) {
  const [{ default: WorkerClass }, rasterWasm] = await Promise.all([
    import('./profile.worker.js?worker&inline'),
    rasterModule(signal),
  ])
  signal.throwIfAborted()
  const worker = new WorkerClass()
  try {
    return await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      worker.onerror = (e) => {
        e.preventDefault()
        reject(Error(e.message))
      }
      worker.onmessage = ({ data }) => (data.error ? reject(Error(data.error)) : resolve(data.result))
      worker.postMessage(
        { geo, grid, rasterWasm },
        Array.from(grid.tiles.values(), (t) => t.buffer),
      )
    })
  } finally {
    worker.terminate()
  }
}

export async function refineOption(course, signal, run = workerFit) {
  const base = (reason) => ({ ...course, fit: { reason } })
  signal.throwIfAborted()
  if (!course.pack || !course.terrain?.tiles || course.fictional)
    return base('No supported fine terrain here. Using the standard driving line.')
  const deadline = new AbortController()
  const cancel = () => deadline.abort(signal.reason)
  signal.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => deadline.abort(), 8000)
  try {
    const original = project(course.route, true)
    const geo = adaptive(original)
    const grid = profileGrid(geo, course.terrain)
    if (!grid) return base('No compatible fine terrain. Using the standard driving line.')
    const result = await run(geo, grid, deadline.signal)
    signal.throwIfAborted()
    if (!result) return base('Insufficient ground evidence. Using the standard driving line.')
    const { points, ...summary } = result
    const { lon, lat, sx, sz, alt, sampleIndices } = geo
    const frozen = { lon, lat, sx, sz, alt, points, route: await digest(course.route) }
    deadline.signal.throwIfAborted()
    return {
      ...course,
      frozen,
      fitIndices: sampleIndices,
      fit: {
        ...summary,
        standard: metrics(original.points),
        version: 1,
        source: course.pack.version,
        crs: 'OGC:CRS84',
        gridM: course.terrain.resolution,
        nativeM: course.terrain.nativeResolution ?? null,
        datum: 'unknown · same IGN grid only',
        uncertaintyM: null,
        method: 'Bilinear bare ground with bounded smoothing',
      },
    }
  } catch {
    signal.throwIfAborted()
    return base('Terrain fit unavailable. Using the standard driving line.')
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
    deadline.abort()
  }
}
