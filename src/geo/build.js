import { download, resolveProviders, receipt, mapzen } from './providers.js'
import { loadLandscape } from './landscape.js'
import { requestedGoals } from '../graph/goals.js'
import { summit } from './summit-data.js'
import { selectPack } from './region.js'
import { localTerrain } from './index.js'
import { distance, turiniBounds } from './presets.js'
import { asWays, overpassQuery, practiceRoad } from './roads.js'
import { localNetwork } from './network.js'
import { routeArea } from '../graph/route-area.js'
import { highResolution, imagery, simulated, terrarium } from './sources.js'

export function extent(points, padding = 0) {
  const x = points.map((p) => p[0]),
    y = points.map((p) => p[1])
  const s = Math.min(...y),
    n = Math.max(...y)
  const dx = padding / (111320 * Math.cos(((s + n) * Math.PI) / 360))
  const dy = padding / 111132
  return [Math.min(...x) - dx, s - dy, Math.max(...x) + dx, n + dy]
}

function validate(ring) {
  if (
    !Array.isArray(ring) ||
    ring.length < 3 ||
    ring.length > 512 ||
    ring.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 85)
  ) {
    throw new Error('Choose an area using 3 to 512 map points between 85° S and 85° N.')
  }
  const bounds = extent(ring)
  const [w, s, e, n] = bounds
  if (distance([w, s], [e, s]) > 15000 || distance([w, s], [w, n]) > 15000) {
    throw new Error('Choose a smaller area, up to 15 km on each side.')
  }
  if (w === e || s === n || distance([w, s], [e, n]) < 300) {
    throw new Error('Select a larger area with at least 300 m of connected road.')
  }
  return bounds
}

// Each service has its own timeout. Never convert explicit cancellation into
// an offline build, even if it happens after the HTTP response has arrived.
async function attempt(signal, ms, fn) {
  signal?.throwIfAborted()
  const controller = new AbortController()
  const cancel = () => controller.abort()
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(cancel, ms)
  try {
    return await fn(controller.signal)
  } catch {
    signal?.throwIfAborted()
    return null
  } finally {
    controller.abort()
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

async function queryRoads(bounds, signal, product = resolveProviders(bounds).roads[0]) {
  if (!product) throw Error('Road lookup disabled')
  const query = overpassQuery(bounds)
  const url = 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(query)
  const response = await download(url, signal, product)
  const json = JSON.parse(await response.text())
  product.release = json.osm3s?.timestamp_osm_base ?? null
  if (json.remark || !Array.isArray(json.elements)) throw new Error('Incomplete road data')
  return asWays(json).map((way) => ({ ...way, timestamp: json.osm3s?.timestamp_osm_base }))
}

export async function pinsNetwork(ring, signal) {
  const [w, s, e, n] = validate(ring)
  const [west, south, east, north] = turiniBounds
  if (w >= west && e <= east && s >= south && n <= north) return localNetwork()
  const ways = await attempt(signal, 16000, (s) => queryRoads(extent(ring, 180), s))
  if (!ways) throw Error('Mapped roads unavailable. Try pins later or generate without pins.')
  return ways
}

// Commit one complete elevation product. Never patch cells across unknown datums.
export async function liveTerrain(bounds, signal, plan = resolveProviders(bounds)) {
  for (const product of plan.terrain) {
    const broad = product.id === mapzen
    const grid = await attempt(signal, broad ? 6500 : 10000, (s) =>
      (broad ? terrarium : highResolution)(bounds, s, product),
    )
    signal?.throwIfAborted()
    if (grid) return grid
    product.failure ??= 'incomplete grid'
  }
  return simulated(bounds)
}

export async function build(ring, { onProgress = () => {}, signal, preferences, pinWays, providers } = {}) {
  signal?.throwIfAborted()
  const bounds = validate(ring)
  const [w, s, e, n] = bounds
  const [west, south, east, north] = turiniBounds
  const local = w >= west && e <= east && s >= south && n <= north
  const pack = local ? selectPack(bounds) : null
  if (local && !pack) throw new Error('Unsupported Turini pack. Reload the game to restore the bundled map.')
  const keys = requestedGoals(preferences?.goals)
  const landscape = {}
  const missing = 'No connected road of at least 300 m here. Try a wider selection.'
  let ways,
    data,
    fictional = false
  if (local) {
    onProgress('Loading the Turini road network and lidar')
    ;[ways, data] = await Promise.all([localNetwork(), localTerrain()])
    if (keys.includes('forest') && pack.coverage.summit !== 'unavailable') landscape.pack = summit
    if (pack.coverage.image === 'unavailable') data = { terrain: data.terrain }
  } else {
    // Request slightly beyond the ring to catch roads with nodes outside it.
    // Always clip back to the exact polygon before importing into Relate.
    const area = extent(ring, 350)
    const plan = resolveProviders(area, providers)
    onProgress('Fetching the area’s road network')
    ways =
      pinWays ??
      (plan.roads.length
        ? await attempt(signal, 16000, (s) => queryRoads(extent(ring, 180), s, plan.roads[0]))
        : null)
    signal?.throwIfAborted()
    if (!ways) {
      if (plan.roads.length) plan.roads[0].failure ??= 'unusable network'
      if (preferences?.recipe) throw Error('Mapped roads unavailable. The pinned route cannot be rebuilt.')
      const practice = practiceRoad(ring, bounds)
      if (!practice) throw new Error(missing)
      ways = [practice]
      fictional = true
    }
    if (!ways.length) throw new Error(missing)
    onProgress(
      fictional ? 'Roads unavailable. Creating a practice route' : 'Loading area elevation and imagery',
    )
    // All branches need elevation before we can compare them.
    const [terrain, image, zones] = await Promise.all([
      liveTerrain(area, signal, plan),
      attempt(signal, 8500, (s) => imagery(area, s, undefined, plan)),
      !fictional && plan.landscape.length && (keys.includes('forest') || keys.includes('villages'))
        ? attempt(signal, 6000, (s) => loadLandscape(area, keys, s, plan.landscape[0]))
        : null,
    ])
    if (zones?.length) landscape.zones = zones
    data = { terrain, imagery: image, delivery: receipt(plan) }
  }
  signal?.throwIfAborted()
  onProgress('Sampling elevations along all roads')
  const request = keys.length ? { ...preferences, landscape } : preferences
  const result = await routeArea(
    { ways, ring, terrain: data.terrain, preferences: request },
    onProgress,
    signal,
  )
  signal?.throwIfAborted()
  if (!result) throw new Error(missing)
  return {
    ...result,
    ...data,
    fictional,
    roadDate: ways[0]?.timestamp,
    roadSource: fictional ? 'Simulated' : 'OpenStreetMap',
    ...(pack && {
      pack: {
        version: pack.version,
        coverage: { ...pack.coverage, ...(!data.imagery && { image: 'unavailable' }) },
      },
    }),
  }
}
