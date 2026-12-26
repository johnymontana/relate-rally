import { loadLandscape } from './landscape.js'
import { requestedGoals } from '../graph/goals.js'
import summit from './m70.json' with { type: 'json' }
import { selectPack } from './region.js'
import { localTerrain } from './index.js'
import { distance, turiniBounds } from './presets.js'
import { asWays, overpassQuery, practiceRoad } from './roads.js'
import { localNetwork } from './network.js'
import { routeArea } from '../graph/route-area.js'
import { highResolution, imagery, simulated, terrarium } from './sources.js'

function extent(points, padding = 0) {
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
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
  }
}

async function queryRoads(bounds, signal) {
  const query = overpassQuery(bounds)
  const url = 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(query)
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Road service unavailable')
  const json = await response.json()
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

async function liveTerrain(bounds, signal) {
  const dem =
    (await attempt(signal, 10000, (s) => highResolution(bounds, s))) ??
    (await attempt(signal, 6500, (s) => terrarium(bounds, s)))
  return dem ?? simulated(bounds)
}

export async function build(ring, { onProgress = () => {}, signal, preferences, pinWays } = {}) {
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
    onProgress('Fetching the area’s road network')
    ways = pinWays ?? (await attempt(signal, 16000, (s) => queryRoads(extent(ring, 180), s)))
    signal?.throwIfAborted()
    if (!ways) {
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
    const area = extent(ring, 350)
    const [terrain, image, zones] = await Promise.all([
      liveTerrain(area, signal),
      attempt(signal, 8500, (s) => imagery(area, s)),
      !fictional && (keys.includes('forest') || keys.includes('villages'))
        ? attempt(signal, 6000, (s) => loadLandscape(area, keys, s))
        : null,
    ])
    if (zones?.length) landscape.zones = zones
    data = { terrain, imagery: image }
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
