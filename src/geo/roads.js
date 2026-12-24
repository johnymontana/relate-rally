import { distance } from './presets.js'

// Keep the local snapshot and live requests on the same road classes and access filters.
export function overpassQuery([west, south, east, north]) {
  const bounds = [south, west, north, east].map((n) => n.toFixed(7)).join(',')
  const roads =
    '(motorway|trunk|primary|secondary|tertiary)(_link)?|unclassified|residential|living_street|service|track|road'
  return (
    '[out:json][timeout:12];way["highway"~"^(' +
    roads +
    ')$"]' +
    '["access"!~"^(private|no|customers|delivery|agricultural|forestry)$"]' +
    '["vehicle"!~"^(private|no)$"]["motor_vehicle"!~"^(private|no)$"]' +
    '["motorcar"!~"^(private|no)$"]["area"!="yes"]' +
    '(' +
    bounds +
    ');out geom;'
  )
}

const lerp = (a, b, t) => (t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
const cross = (x, y, u, v) => x * v - y * u

export function inside(point, ring) {
  let result = false
  const [x, y] = point
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i],
      b = ring[j]
    // Include roads lying on an edge of a box or polygon.
    const dx = b[0] - a[0],
      dy = b[1] - a[1]
    if (
      Math.abs(cross(dx, dy, x - a[0], y - a[1])) <= (Math.abs(dx) + Math.abs(dy)) * 1e-12 &&
      x >= Math.min(a[0], b[0]) &&
      x <= Math.max(a[0], b[0]) &&
      y >= Math.min(a[1], b[1]) &&
      y <= Math.max(a[1], b[1])
    )
      return true
    const straddles = (a[1] > y) !== (b[1] > y)
    if (straddles && x < (dx * (y - a[1])) / dy + a[0]) result = !result
  }
  return result
}

// Split at all boundary intersections, including when a road crosses a
// concavity and re-enters the selection between two adjacent OSM points.
export function clip(a, b, ring) {
  const cuts = [0, 1]
  const dx = b[0] - a[0],
    dy = b[1] - a[1]
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const c = ring[j],
      d = ring[i]
    const ex = d[0] - c[0],
      ey = d[1] - c[1]
    const det = cross(dx, dy, ex, ey)
    if (Math.abs(det) < 1e-18) continue
    const x = c[0] - a[0],
      y = c[1] - a[1]
    const t = cross(x, y, ex, ey) / det
    const u = cross(x, y, dx, dy) / det
    if (t > 1e-10 && t < 1 - 1e-10 && u >= -1e-10 && u <= 1 + 1e-10) cuts.push(t)
  }
  cuts.sort((a, b) => a - b)
  const result = []
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1],
      hi = cuts[i]
    if (hi - lo > 1e-9 && inside(lerp(a, b, (lo + hi) / 2), ring)) {
      result.push([lerp(a, b, lo), lerp(a, b, hi)])
    }
  }
  return result
}

function estimateSurface(tags) {
  if (/^(dirt|earth|grass|ground|mud|sand|clay)$/.test(tags.surface)) return 'dirt'
  if (/^(gravel|pebblestone|fine_gravel|compacted|unpaved|rock)$/.test(tags.surface)) return 'gravel'
  if (!tags.surface && tags.highway === 'track') {
    if (tags.tracktype === 'grade1') return 'asphalt'
    if (/^grade[45]$/.test(tags.tracktype)) return 'dirt'
    return 'gravel'
  }
  return 'asphalt'
}

export function asWays({ elements }) {
  return elements
    .filter((e) => e.type === 'way' && e.geometry?.length > 1)
    .map(({ id, nodes, geometry, tags = {} }) => ({
      wayId: id,
      nodeIds: nodes,
      line: geometry.map((p) => [p.lon, p.lat]),
      surface: estimateSurface(tags),
      inferredSurface: !tags.surface,
      name: tags.name || tags.ref || 'Rally stage',
    }))
}

// If the network is unavailable, build a clearly marked fictional stage on a
// long chord of the selection. Reject bends crossing any part of the boundary.
export function practiceRoad(ring, [west, south, east, north]) {
  const cx = (west + east) / 2,
    cy = (south + north) / 2
  const w = east - west,
    h = north - south
  let a,
    b,
    longest = 0
  for (let i = 0; i < 12; i++) {
    const x = Math.cos((i * Math.PI) / 12),
      y = Math.sin((i * Math.PI) / 12)
    for (let offset = -5; offset <= 5; offset++) {
      const point = (t) => [cx + w * (t * x - (offset * y) / 10), cy + h * (t * y + (offset * x) / 10)]
      for (const [p, q] of clip(point(-1), point(1), ring)) {
        const length = distance(p, q)
        if (length > longest) {
          longest = length
          a = p
          b = q
        }
      }
    }
  }
  if (longest < 330) return null
  const cos = Math.cos((cy * Math.PI) / 180)
  const dx = (b[0] - a[0]) * cos,
    dy = b[1] - a[1]
  const run = Math.min(6600, longest * 0.92)
  const steps = Math.ceil(run / 25)
  for (let scale = 1; scale >= 0; scale -= 0.125) {
    const line = []
    let length = 0
    for (let i = 0; i <= steps; i++) {
      const d = (i * run) / steps
      const t = 0.5 + (d - run / 2) / longest
      const [x, y] = lerp(a, b, t)
      const wave = Math.sin(d / 87) + 0.3 * Math.sin(d / 43)
      const offset = ((scale * wave * Math.min(60, run / 9)) / longest) * Math.sin((Math.PI * i) / steps)
      const p = [x - (offset * dy) / cos, y + offset * dx]
      if (i) {
        const q = line.at(-1)
        if (!inside(p, ring) || clip(q, p, ring).length !== 1) break
        length += distance(q, p)
      }
      line.push(p)
    }
    if (line.length === steps + 1) {
      return {
        line,
        length,
        name: 'Practice stage',
        surface: 'gravel',
        roadSource: 'Simulated',
        fictional: true,
      }
    }
  }
  return null
}
