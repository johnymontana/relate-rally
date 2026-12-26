import { lateralPoint } from '../drive.js'
import { rings } from './buildings.js'
import { groundZones } from './cover.js'
import { inside } from './roads.js'

// Local east/south metres. Cells are only the broad phase. Never fill a hole
// or close an entrance based on the bounds or a centre-of-cell sample.
const size = 12
const tile = (x) => Math.floor(x / size)
const key = (x, z) => x * 100000 + z
const priority = [
  'building',
  'structure',
  'wall',
  'water',
  'sidewalk',
  'entrance',
  'parking',
  'branch',
  'pavement',
  'open',
  'forest',
]
function distance2([x, z], [u, v], [a, b]) {
  const dx = a - u,
    dz = b - v
  const t = Math.min(1, Math.max(0, ((x - u) * dx + (z - v) * dz) / (dx * dx + dz * dz || 1)))
  return (x - u - t * dx) ** 2 + (z - v - t * dz) ** 2
}
const orient = ([x, z], [u, v], [a, b]) => (u - x) * (b - z) - (v - z) * (a - x)
function touches(p, q, a, b, r2) {
  if (distance2(p, a, b) <= r2) return true
  if (p === q) return false
  return (
    distance2(q, a, b) <= r2 ||
    distance2(a, p, q) <= r2 ||
    distance2(b, p, q) <= r2 ||
    (orient(p, q, a) * orient(p, q, b) < 0 && orient(a, b, p) * orient(a, b, q) < 0)
  )
}
function intersects(f, p, q, r) {
  if (f.segment) return touches(p, q, ...f.segment, (r + f.radius) ** 2)
  for (const ring of f.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      if (touches(p, q, ring[j], ring[i], r * r)) return true
  }
  return inside(p, f.rings[0]) && !f.rings.some((ring, i) => i && inside(p, ring))
}

export function occupancy(road, geo) {
  const cells = new Map()
  const pack = road.geography
  const local = ([lon, lat]) => [(lon - geo.lon) * geo.sx, (geo.lat - lat) * geo.sz]
  const pair = (p) => [p.x, p.z]
  function add(f, points, margin = 0) {
    const xs = points.map((p) => p[0]),
      zs = points.map((p) => p[1])
    const x0 = tile(Math.min(...xs) - margin),
      x1 = tile(Math.max(...xs) + margin)
    const z0 = tile(Math.min(...zs) - margin),
      z1 = tile(Math.max(...zs) + margin)
    // Never allocate an unbounded index for a malformed optional layer.
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > 16384) return
    f.rank = priority.indexOf(f.kind)
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const k = key(x, z)
        if (!cells.has(k)) cells.set(k, [])
        cells.get(k).push(f)
      }
  }
  for (const zone of [
    ...groundZones(pack),
    ...(pack?.buildings ?? []).map((b) => ({ ...b, kind: 'building' })),
  ]) {
    const polygons = rings(zone).map((r) => r.map(local))
    add(
      { id: String(zone.id ?? zone.kind), kind: zone.kind, level: zone.level ?? 0, rings: polygons },
      polygons[0],
    )
  }
  for (const b of pack?.branches ?? []) {
    const line = b.line.map(local)
    for (let i = 1; i < line.length; i++) {
      const segment = [line[i - 1], line[i]]
      add({ ...b, segment }, segment, b.radius)
    }
  }
  // Follow both edges through asymmetric tapers. Use the same strip rows
  // as the mesh, including changes inside a single sample.
  for (const f of pack?.infrastructure ?? []) {
    if (f.reason) continue
    for (let i = 0; i < f.points.length; i++) {
      const segment = [f.points[i], f.points[i + 1] ?? f.points[i]]
      add(
        {
          id: f.id,
          kind: f.kind === 'retaining_wall' ? 'wall' : 'structure',
          segment,
          radius: f.radius,
          level: 0,
        },
        segment,
        f.radius,
      )
    }
  }
  for (const s of pack?.structures ?? []) {
    if (s.kind !== 'bridge' && s.kind !== 'tunnel') continue
    const count = Math.ceil((s.end - s.start) / 1.5)
    for (let i = 0; i < count; i++) {
      const m = s.start + ((s.end - s.start) * i) / count
      const a = road.at(m),
        b = road.at(s.start + ((s.end - s.start) * (i + 1)) / count)
      const segment = [pair(a), pair(b)]
      const radius = Math.max(a.left, a.right, b.left, b.right) + Math.max(a.shoulder, b.shoulder) + 1.45
      add({ id: s.id, kind: 'structure', segment, radius, level: 0 }, segment, radius)
    }
  }
  let previous
  for (const p of trackRows(road)) {
    const sides = [pair(lateralPoint(p, -p.left)), pair(lateralPoint(p, p.right))]
    if (previous) {
      const ring = [...previous, sides[1], sides[0]]
      add({ id: 'road', kind: 'pavement', rings: [ring], level: p.deck ? 1 : 0 }, ring)
    }
    previous = sides
  }
  for (const bucket of cells.values())
    bucket.sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  function hit(a, r = 0, b = a, level = 0, paint = false) {
    const p = pair(a),
      q = a === b ? p : pair(b)
    const x1 = tile(Math.max(a.x, b.x) + r),
      z1 = tile(Math.max(a.z, b.z) + r)
    let best
    for (let i = tile(Math.min(a.x, b.x) - r); i <= x1; i++)
      for (let j = tile(Math.min(a.z, b.z) - r); j <= z1; j++) {
        const bucket = cells.get(key(i, j))
        if (!bucket) continue
        for (const f of bucket) {
          if (best && (f.rank > best.rank || (f.rank === best.rank && f.id >= best.id))) break
          if ((level !== null && level !== f.level) || f.kind === 'forest') continue
          if (paint && (f.kind === 'pavement' || f.kind === 'open')) continue
          if (intersects(f, p, q, r)) {
            best = f
            break
          }
        }
      }
    return best
  }
  const material = (p, r = 0) => {
    const f = hit(p, r, p, 0, true)
    return f?.kind === 'parking' ||
      f?.kind === 'entrance' ||
      (f?.kind === 'branch' && f.surface === 'asphalt')
      ? f
      : null
  }
  // Re-run the same swept barrier tests as scenery without creating a WebGL scene.
  function debug(m) {
    const p = road.at(m)
    const occupied = [],
      rejected = []
    for (let i = tile(p.x) - 2; i <= tile(p.x) + 2; i++)
      for (let j = tile(p.z) - 2; j <= tile(p.z) + 2; j++) {
        if (!cells.has(key(i, j))) continue
        const x = i * size,
          z = j * size
        const kinds = [...new Set(cells.get(key(i, j)).map((f) => f.kind))]
        occupied.push({ x, z, size, kinds })
      }
    for (let s = Math.max(-15, Math.floor(m / 3) * 3 - 24); s < Math.min(road.length + 35, m + 24); s += 3) {
      for (const side of [-1, 1]) {
        const a = road.point(s, road.railAt(s, side)),
          b = road.point(s + 3, road.railAt(s + 3, side))
        const obstacle = hit(a, 0.14, b)
        if (obstacle) rejected.push({ a, b, kind: obstacle.kind, id: obstacle.id })
      }
    }
    return { occupied, rejected }
  }
  return {
    hit,
    material,
    apron: (p, r) => !!material(p, r),
    debug,
    painted: !!(pack?.bounds || pack?.branches?.length || pack?.coverZones?.length),
  }
}

export function trackRows(road) {
  const distances = new Set(road.surfaceSpans.slice(0, -1).map(({ end }) => end * road.length))
  const steps = Math.ceil(road.length / 1.5)
  for (let i = -26; i <= steps + 26; i++) distances.add((i * road.length) / steps)
  for (const { start, end } of road.tapers) {
    distances.add(start)
    distances.add(end)
  }
  const decks = deckSpans(road)
  for (const { start, end } of decks) {
    distances.add(start)
    distances.add(end)
  }
  return [...distances]
    .sort((a, b) => a - b)
    .map((m) => ({ ...road.at(m), m, deck: decks.some((c) => m > c.start && m <= c.end) }))
}

export function deckSpans(road) {
  return [
    ...(road.geography?.crossings ?? []),
    ...(road.geography?.structures ?? []).filter(
      (s) => s.kind === 'bridge' && !s.lower?.startsWith('TRON_EAU'),
    ),
  ]
}
