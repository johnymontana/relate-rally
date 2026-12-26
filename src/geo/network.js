import { checkedBlob } from './region.js'
import { drape } from './index.js'
import { distance } from './presets.js'
import { clip } from './roads.js'
import { sampleHeight } from './terrain.js'

// Some hosts set Content-Encoding: gzip for .gz files. fetch() then returns
// the decoded JSON. Only decompress when the gzip signature is still present.
export async function decodeNetwork(blob) {
  const bytes = new Uint8Array(await blob.slice(0, 2).arrayBuffer())
  const body =
    bytes[0] === 31 && bytes[1] === 139 ? blob.stream().pipeThrough(new DecompressionStream('gzip')) : blob
  const { ways, timestamp } = await new Response(body).json()
  if (!ways?.length) throw new Error('Missing road network in the Turini map pack')
  return ways.map((way) => ({ ...way, timestamp }))
}

let local
export function localNetwork() {
  return (local ??= fetch('/geo/roads.json.gz')
    .then((response) => {
      if (!response.ok) throw new Error('The Turini road network could not be loaded')
      return response.blob()
    })
    .then((blob) => checkedBlob('network', blob))
    .then(decodeNetwork)
    .catch((error) => {
      local = null
      throw error
    }))
}

const coordinateKey = ([x, y]) => x.toFixed(10) + ',' + y.toFixed(10)

// Coincident bridge and tunnel coordinates must not create junctions. Use
// original OSM node identity where present. Synthetic roads lack node IDs.
function vertexKey(way, i) {
  return way.nodeIds?.[i] ?? coordinateKey(way.line[i])
}

// Cut each way at polygon boundaries and collect contiguous spans in OSM
// order. A way can enter a concave selection several times. The clipping
// keys are scoped to the original physical segment, not just a coordinate.
function spans(ways, ring) {
  const links = new Set(),
    degree = new Map(),
    runs = []
  for (const way of ways) {
    // Measure over the entire input way, including pieces clipped out of the selection.
    const cumulative = [0]
    for (let i = 1; i < way.line.length; i++)
      cumulative.push(cumulative[i - 1] + distance(way.line[i - 1], way.line[i]))
    const total = cumulative.at(-1)
    let run
    for (let i = 1; i < way.line.length; i++) {
      const a = way.line[i - 1],
        b = way.line[i]
      const u = vertexKey(way, i - 1),
        v = vertexKey(way, i)
      if (u === v) continue
      const id = u < v ? u + ':' + v : v + ':' + u
      if (links.has(id)) continue
      links.add(id)
      for (const [p, q] of clip(a, b, ring)) {
        if (distance(p, q) < 1e-5) continue
        const from = p === a ? u : id + '@' + coordinateKey(p)
        const to = q === b ? v : id + '@' + coordinateKey(q)
        degree.set(from, (degree.get(from) || 0) + 1)
        degree.set(to, (degree.get(to) || 0) + 1)
        const at = (point) =>
          point === b ? cumulative[i] / total : (cumulative[i - 1] + distance(a, point)) / total
        if (!run || run.keys.at(-1) !== from) {
          run = { way, line: [p], keys: [from], fractions: [at(p)] }
          runs.push(run)
        }
        run.line.push(q)
        run.keys.push(to)
        run.fractions.push(at(q))
      }
    }
  }
  return { runs, degree }
}

// Map layers can use the same clipped geometry without needing the DEM.
export function clipWays(ways, ring) {
  return spans(ways, ring).runs.map(({ way, line, keys }) => ({ ...way, line, nodeIds: keys }))
}

// Introduce evenly spaced potential stage endpoints on long junction-free
// stretches. Keep all intermediate OSM vertices including every hairpin.
// Even a tiny roundabout needs distinct traversable links, not a self-loop.
function splitSpan(line, closed, emit) {
  const lengths = []
  let total = 0
  for (let i = 1; i < line.length; i++) {
    const meters = distance(line[i - 1], line[i])
    lengths.push(meters)
    total += meters
  }
  const count = Math.max(closed ? 3 : 1, Math.ceil(total / 210))
  let next = 1,
    start = 0,
    part = [line[0]]
  for (let i = 0; i < lengths.length; i++) {
    const a = line[i],
      b = line[i + 1]
    const end = start + lengths[i]
    while (next < count && (next * total) / count <= end) {
      const f = ((next * total) / count - start) / lengths[i]
      const point = f >= 1 - 1e-9 ? b : [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]
      part.push(point)
      emit(part, false, next / count)
      part = [point]
      next++
    }
    if (part.at(-1) !== b) part.push(b)
    start = end
  }
  emit(part, true, 1)
}

// Geographic preprocessing only. No component, shortest path or course is
// selected here. Every clipped road is passed to the embedded graph.
export function prepareNetwork(ways, ring, terrain) {
  const { runs, degree } = spans(ways, ring)
  const nodes = [],
    edges = [],
    ids = new Map()
  function node([lon, lat], key) {
    if (key !== undefined && ids.has(key)) return ids.get(key)
    const id = nodes.length
    nodes.push({ id, key, lon, lat, elevation: terrain ? sampleHeight(terrain, lon, lat) : 0 })
    if (key !== undefined) ids.set(key, id)
    return id
  }
  for (const { way, line, keys, fractions } of runs) {
    let i = 0
    for (let j = 1; j < keys.length; j++) {
      if (degree.get(keys[j]) === 2 && j !== keys.length - 1) continue
      let a = node(line[i], keys[i])
      let startFraction = fractions[i]
      splitSpan(line.slice(i, j + 1), keys[i] === keys[j], (points, last, t) => {
        const endFraction = last ? fractions[j] : fractions[i] + t * (fractions[j] - fractions[i])
        const b = node(points.at(-1), last ? keys[j] : undefined)
        // Sum the same sampled, filtered grades used for the driving profile.
        // A ridge between equal-height endpoints still counts as a climb.
        const profile = terrain ? drape(points, terrain) : []
        let meters = 0,
          climb = 0,
          descent = 0
        for (let k = 1; k < points.length; k++) meters += distance(points[k - 1], points[k])
        for (let k = 1; k < profile.length; k++) {
          const rise = profile[k][2] - profile[k - 1][2]
          if (rise > 0) climb += rise
          else descent -= rise
        }
        edges.push({
          id: edges.length,
          a,
          b,
          line: points,
          meters,
          climb,
          descent,
          wayId: way.wayId,
          ...(way.ref && {ref:way.ref}),
          level: way.level,
          startFraction,
          endFraction,
          name: way.name || 'Rally stage',
          surface: way.surface || 'asphalt',
          inferredSurface: Boolean(way.inferredSurface),
          surfaceEvidence: way.surfaceEvidence ?? (way.inferredSurface ? 'inferred' : 'mapped'),
          carriageway: way.carriageway,
          widthTag: way.widthTag,
          rawWidth: way.rawWidth,
          shoulder: way.shoulder,
          surfaceClass: way.surfaceClass,
          rawSurface: way.rawSurface,
          roadClass: way.roadClass,
          tracktype: way.tracktype,
        })
        startFraction = endFraction
        a = b
      })
      i = j
    }
  }
  return { nodes, edges }
}
