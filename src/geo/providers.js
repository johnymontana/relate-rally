import { registry, permitted } from './releases.js'

const globe = [-180, -85, 180, 85]
const france = [-5.3, 41.2, 9.7, 51.3]
const usa = [-125, 24, -66, 50]
const MiB = 1024 * 1024
export const sentinel = 'EOxCloudless · Sentinel-2 (2017)'
export const mapzen = 'Mapzen Terrain Tiles'

// Bounding boxes are request hints. No entry certifies actual coverage. A
// whole-response check is still required, especially near national borders.
export const services = [
  ['overpass', 'roads', globe, 16, 'practice'],
  ['IGN LiDAR HD', 'terrain', france, 12, mapzen, 1],
  ['USGS 3DEP', 'terrain', usa, 12, mapzen, 1],
  [mapzen, 'terrain', globe, 4, 'simulated'],
  ['IGN BD ORTHO', 'imagery', france, 8, sentinel, 1],
  [sentinel, 'imagery', globe, 4, 'none', 10],
  ['overpass', 'landscape', globe, 4, 'unknown'],
].map(([id, layer, bounds, limit, fallback, pitch]) => ({
  id,
  layer,
  bounds,
  limit: limit * MiB,
  fallback,
  pitch,
  native: id === sentinel ? 10 : null,
  unit: layer === 'terrain' ? 'm' : null,
  datum: null,
  cors: 'required',
  cost: 'No paid access',
  coverage: 'unknown',
  enabled: true,
  expires: null,
}))

const contains = ([w, s, e, n], [a, b, c, d]) => w <= a && s <= b && e >= c && n >= d

// policy can withhold a delivery method but cannot grant a new right.
// Copy only the fields needed for one generation and its diagnostics.
export function resolveProviders(bounds, { disabled = [], now = Date.now() } = {}, candidates = services) {
  const layers = { roads: [], terrain: [], imagery: [], landscape: [] }
  for (const p of candidates) {
    const source = registry[p.id]
    if (
      !p.enabled ||
      !source ||
      disabled.includes(p.id) ||
      disabled.includes(p.layer) ||
      !contains(p.bounds, bounds) ||
      !['lookup', 'derive', 'cache'].every((op) => permitted(p.id, op)) ||
      (p.expires != null && !(Date.parse(p.expires) > now)) ||
      (p.layer === 'terrain' && (p.unit !== 'm' || p.datum !== null))
    )
      continue
    layers[p.layer].push({ ...p, release: source.release, notice: source.notice, bytes: 0, requests: 0 })
  }
  return layers
}

// Account for the decoded HTTP response body, including unsuccessful
// candidates. Multiple Terrain Tiles requests share one product budget.
export async function download(url, signal, product) {
  product.requests++
  let reader
  try {
    const response = await fetch(url, { signal })
    if (!response.ok || response.status === 206 || !response.body) {
      product.failure = response.status === 429 ? 'rate limited' : 'incomplete response'
      await response.body?.cancel()
      throw Error(product.failure)
    }
    reader = response.body.getReader()
    const chunks = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      product.bytes += value.byteLength
      if (product.bytes > product.limit) {
        product.failure = 'over budget'
        await reader.cancel()
        throw Error(product.failure)
      }
      chunks.push(value)
    }
    return new Blob(chunks, { type: response.headers.get('content-type') || '' })
  } catch (e) {
    product.failure ??= signal?.aborted ? 'interrupted' : 'unavailable'
    throw e
  } finally {
    reader?.releaseLock()
  }
}

export function receipt(plan) {
  return Object.values(plan)
    .flat()
    .filter((p) => p.requests)
    .map(({ id, layer, release, bytes, requests, failure }) => ({
      id,
      layer,
      release,
      bytes,
      requests,
      ...(failure && { failure }),
    }))
}

// Metres on the driven axis, counting each visit. These are evidence counts,
// not independent accuracy checks. A generated line earns no mapped credit.
export function report(course) {
  const { facts, terrain, imagery } = course
  const mapped = !course.fictional && !facts.fictional && !!facts.linear
  const observations = new Map(facts.observations.map((o) => [o.id, o.confidence]))
  const measured = (id) => ['mapped', 'reviewed', 'confirmed'].includes(observations.get(id))
  const width = facts.sections
    .filter((r) => r.width && (!r.widthEvidence || measured(r.widthEvidence)))
    .reduce((n, r) => n + r.end - r.start, 0)
  const surface = facts.surfaces.filter((r) => measured(r.evidence)).reduce((n, r) => n + r.end - r.start, 0)
  return {
    driven: Math.round(facts.length),
    roads: mapped ? 'OpenStreetMap' : course.fictional || facts.fictional ? 'Practice road' : 'Unknown',
    mapped: mapped ? Math.round(facts.length) : 0,
    width: mapped ? Math.round(width * facts.length) : 0,
    surface: mapped ? Math.round(surface * facts.length) : 0,
    terrain: terrain.source,
    grid: terrain.fictional ? 0 : (terrain.data?.length ?? 0),
    image: imagery?.source ?? null,
    poi: new Set(facts.buildings.flatMap((b) => b.places ?? (b.place ? [b.place] : [])).map((p) => p.id))
      .size,
  }
}
