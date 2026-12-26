import { openSpatial } from '@johnymontana/spatially-relate'
import { distance, turiniBounds } from './presets.js'
import { prepareNetwork } from './network.js'
import { reference, validateRecipe } from './pins.js'

export const TRACK_BYTES = 4 * 1024 * 1024
export class TrackError extends Error {}
const fail = (message) => {
  throw new TrackError(message)
}
function check(points) {
  if (
    points.length < 2 ||
    points.some(
      (p) =>
        !Array.isArray(p) ||
        !Number.isFinite(p[0]) ||
        !Number.isFinite(p[1]) ||
        Math.abs(p[0]) > 180 ||
        Math.abs(p[1]) > 85,
    )
  )
    fail('Use WGS84 lines with at least two valid points between 85° S and 85° N.')
  if (points.some((p, i) => i && Math.abs(p[0] - points[i - 1][0]) > 180))
    fail('Choose a line on one side of the date line.')
}

// Strip GeoJSON metadata before import. Each track gets its own in-memory
// store so the GPX attributes and run record cannot reach the stage graph.
function cleanJSON(text) {
  const value = JSON.parse(text)
  const entries = value.type === 'FeatureCollection' ? value.features : [value]
  if (value.crs || !Array.isArray(entries) || !entries.length || entries.length > 64)
    fail('Choose up to 64 WGS84 line features.')
  let partCount = 0,
    pointCount = 0
  const features = entries.map((f, index) => {
    const g = f.type === 'Feature' ? f.geometry : f
    if (!['LineString', 'MultiLineString'].includes(g?.type))
      fail('Choose a GeoJSON LineString or MultiLineString.')
    const clean = (points) => {
      if (++partCount > 64 || (pointCount += points.length) > 50000)
        fail('Choose a recording with up to 64 parts and 50,000 points.')
      check(points)
      return points.map(([x, y]) => [x, y])
    }
    return {
      type: 'Feature',
      properties: { part: index },
      geometry: {
        type: g.type,
        coordinates: g.type === 'MultiLineString' ? g.coordinates.map(clean) : clean(g.coordinates),
      },
    }
  })
  return JSON.stringify({ type: 'FeatureCollection', features })
}

export async function readTrack(file, wasm) {
  if (!file?.size || file.size > TRACK_BYTES) fail('Select a nonempty GPX or GeoJSON file up to 4 MiB.')
  let text = (await file.text()).trim()
  const xml = text.startsWith('<')
  if (xml && (/<!DOCTYPE|<!ENTITY/i.test(text) || !/<gpx[\s>]/i.test(text)))
    fail('Choose a standard GPX track without external declarations.')
  if (xml) {
    let count = 0
    for (const _ of text.matchAll(/<(?:[\w-]+:)?(?:trkpt|rtept|wpt)\b/gi))
      if (++count > 50000) fail('Choose a recording with up to 50,000 points.')
  } else text = cleanJSON(text)
  const input = new File([text], xml ? 'local.gpx' : 'local.geojson')
  const db = await openSpatial({ ...wasm, ontology: false })
  try {
    await db.run('geo-inspect', {}, input)
    const result = await db.run('geo-import', { label: 'Recording' }, input)
    if (result.status !== 'complete') fail('The recording could not be read completely.')
    const { rows } = await db.query(
      "MATCH (n:Recording) WHERE n.geomType IN ['LineString','MultiLineString'] RETURN n.geom AS line",
    )
    const parts = []
    let count = 0
    for (const { line } of rows) {
      // Read only line coordinates in the package's normalized WKT output.
      for (const [_, part] of line.matchAll(/\(([^()]+)\)/g)) {
        const points = part.split(',').map((pair) => pair.trim().split(/\s+/).slice(0, 2).map(Number))
        check(points)
        count += points.length
        if (count > 50000 || parts.length >= 64)
          fail('Choose a recording with up to 64 parts and 50,000 points.')
        const stations = [0]
        for (let i = 1; i < points.length; i++)
          stations.push(stations.at(-1) + distance(points[i - 1], points[i]))
        parts.push({ points, stations, length: stations.at(-1) })
      }
    }
    if (!parts.some((p) => p.length >= 300))
      fail('Choose a recording with a continuous part of at least 300 m.')
    return parts
  } finally {
    await db.close()
  }
}

export function trimTrack({ points, stations, length }, start, end) {
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end > length ||
    end - start < 300 ||
    end - start > 8000
  )
    fail('Choose 300–8,000 m within one part.')
  const line = []
  for (let i = 1; i < points.length; i++) {
    const a = stations[i - 1],
      b = stations[i]
    if (b <= start || b === a) continue
    if (a >= end) break
    const point = (m) => points[i - 1].map((x, j) => x + ((points[i][j] - x) * (m - a)) / (b - a))
    if (!line.length) line.push(point(start))
    line.push(point(Math.min(end, b)))
  }
  check(line)
  return line
}

// Round the working area outward. A saved polygon contains no raw endpoints.
export function trackArea(line) {
  const x = line.map((p) => p[0]),
    y = line.map((p) => p[1])
  const [west, south, east, north] = turiniBounds
  const local = line.every(([x, y]) => x >= west && x <= east && y >= south && y <= north)
  const floor = (v) => Math.floor(v * 1000) / 1000,
    ceil = (v) => Math.ceil(v * 1000) / 1000
  const pad =
    0.0008 / Math.cos((Math.max(Math.abs(Math.min(...y)), Math.abs(Math.max(...y))) * Math.PI) / 180)
  const w = Math.max(local ? west : -180, floor(Math.min(...x) - pad)),
    e = Math.min(local ? east : 180, ceil(Math.max(...x) + pad))
  const s = Math.max(local ? south : -85, floor(Math.min(...y) - 0.0008)),
    n = Math.min(local ? north : 85, ceil(Math.max(...y) + 0.0008))
  return {
    local,
    polygon: [
      [w, s],
      [w, n],
      [e, n],
      [e, s],
    ],
  }
}

async function networkRouter(store, network) {
  const { edges, nodes } = network
  if (!edges.length || edges.length > 15000) fail('Choose a shorter section with mapped roads.')
  await store.query(
    'UNWIND $nodes AS n CREATE (:Junction {key:n.key,loc:point({longitude:n.lon,latitude:n.lat}),srid:4326})',
    { nodes: nodes.map((n) => ({ key: String(n.id), lon: n.lon, lat: n.lat })) },
  )
  await store.query('CREATE INDEX junction FOR (j:Junction) ON (j.key)')
  for (let i = 0; i < edges.length; i += 500) {
    const arcs = edges.slice(i, i + 500).flatMap((e) =>
      [false, true].map((reverse) => ({
        a: String(reverse ? e.b : e.a),
        b: String(reverse ? e.a : e.b),
        lengthM: e.meters,
        key: e.id + (reverse ? '/r' : '/f'),
        sourceKey: String(e.id),
        geom:
          'LINESTRING(' +
          (reverse ? e.line.toReversed() : e.line).map(([x, y]) => x + ' ' + y).join(',') +
          ')',
      })),
    )
    await store.query(
      'UNWIND $arcs AS e MATCH (a:Junction {key:e.a}),(b:Junction {key:e.b}) CREATE (a)-[r:SEGMENT]->(b) SET r=e',
      { arcs },
    )
  }
  return store.router({ profile: 'drive', weight: 'distance', 'snap-mode': 'edge', 'any-component': true })
}

export function toRecipe(edges, part) {
  if (part.gaps.length || !part.intervals.length)
    fail('Gap in the match. Trim to one connected stretch and retry.')
  const chain = []
  for (const interval of part.intervals) {
    for (const span of interval.segments) {
      const [id, dir] = span.key.split('/')
      const edge = edges[Number(id)]
      const forward = dir === 'f'
      const from = forward ? span.startFraction : 1 - span.startFraction
      const to = forward ? span.endFraction : 1 - span.endFraction
      const last = chain.at(-1)
      if (last?.edge === edge && last.dir === dir && Math.abs(last.to - from) < 1e-6) last.to = to
      else if (span.lengthM > 0.001) chain.push({ edge, dir, from, to })
    }
  }
  if (!chain.length) fail('No driveable road matched. Choose another part.')
  const pin = ({ edge }, t) => ({
    ref: reference(edge),
    fraction: t * edge.meters < 0.05 ? 0 : (1 - t) * edge.meters < 0.05 ? 1 : t,
  })
  const stops = [pin(chain[0], chain[0].from)]
  // Keep the exit from the first partial edge and entrance to the last
  // one, including a change of direction halfway along an edge.
  if (chain.length > 1) stops.push(pin(chain[0], chain[0].to))
  for (const link of chain.slice(1, -1)) {
    if (Math.abs(link.to - link.from) > 0.999999)
      stops.push({ ref: reference(link.edge), direction: link.dir === 'f' ? 1 : -1 })
    else {
      stops.push(pin(link, link.from), pin(link, link.to))
    }
  }
  if (chain.length > 2) stops.push(pin(chain.at(-1), chain.at(-1).from))
  stops.push(pin(chain.at(-1), chain.at(-1).to))
  const uncertain = part.samples.filter((s) => s.ambiguous || s.residualM > 15).length
  const review = part.intervals.some((i) => i.reason) || uncertain > 0
  const recipe = { stops, excluded: [], recording: { review, uncertain, samples: part.samples.length } }
  if (stops.length > 128) fail('This section crosses too many links. Trim to a shorter drive.')
  validateRecipe(recipe)
  return recipe
}

export async function matchRecording(line, ways, polygon, wasm) {
  const network = prepareNetwork(ways, polygon, null)
  const store = await openSpatial({ ...wasm, ontology: false })
  let router
  try {
    router = await networkRouter(store, network)
    // Keep both exact ends. Bound the number of searches on dense GPS logs.
    const coordinates = [line[0]]
    for (const p of line.slice(1, -1)) if (distance(coordinates.at(-1), p) >= 10) coordinates.push(p)
    coordinates.push(line.at(-1))
    const result = await router.matchTrack(
      { type: 'LineString', coordinates },
      { radiusM: 40, candidates: 6, maxJumpM: 800, ambiguityM: 5 },
    )
    const part = result.parts[0]
    if (!part || part.samples.length !== coordinates.length || result.parts.length !== 1 || part.gaps.length)
      fail('Unmatched or disconnected samples. Trim to a continuous mapped stretch.')
    if (result.lengthM < 300 || result.lengthM > 8000)
      fail('The matched road must be 300–8,000 m. Adjust the trim.')
    return {
      recipe: toRecipe(network.edges, part),
      lines: part.intervals
        .map((i) => i.geometry)
        .filter((g) => g.type === 'LineString')
        .map((g) => g.coordinates),
      metres: result.lengthM,
      uncertain: part.samples.filter((s) => s.ambiguous || s.residualM > 15).map((s) => s.at),
    }
  } finally {
    router?.free()
    await store.close()
  }
}
