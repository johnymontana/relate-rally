import { courseGeo } from '../drive.js'
import { measure } from '../graph/course.js'
import { digest } from '../graph/revision.js'
import { metrics } from './profile-fit.js'

// Reviewed against the pinned OSM endpoints, IGN road positions and the
// *same* fine grid as the road. Never mix BD TOPO XYZ with this local datum.
export const reviewed = [
  {
    way: 973254480,
    id: 'TRONROUT0000000074236566',
    kind: 'bridge',
    lower: 'TRON_EAU0000000073963746',
    from: 0,
    to: 1,
    ends: [
      [7.4142227, 43.961824, 1021.34],
      [7.4141445, 43.9615872, 1020.16],
    ],
  },
  {
    way: 758064450,
    id: 'TRONROUT0000000074237194',
    kind: 'tunnel',
    from: 0,
    to: 1,
    ends: [
      [7.4121136, 43.9543648, 932.75],
      [7.4125827, 43.9540042, 929.11],
    ],
  },
]
const pack = 'turini-f628c858f5d8b8b1'

export function hasStructures(course) {
  return (
    course.pack?.version === pack &&
    !course.fictional &&
    course.visits?.some((v) => reviewed.some((s) => s.way === v.way))
  )
}

// Resolve against one visit only. Fractional boundaries stay inside the
// source edge even on a doubled-back route or a reversed traversal.
function boundary(course, indices, v, f) {
  const t = (f - v.from) / (v.to - v.from)
  if (!(t >= 0 && t <= 1)) return null
  if (t === 0) return indices[v.first]
  if (t === 1) return indices[v.last]
  const station = [0]
  for (let i = v.first + 1; i <= v.last; i++) {
    const a = course.route[i - 1],
      b = course.route[i]
    station.push(station.at(-1) + Math.hypot((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]))
  }
  const m = station.at(-1) * t
  const j = station.findIndex((d) => d >= m)
  const i = v.first + j
  return (
    indices[i - 1] + ((indices[i] - indices[i - 1]) * (m - station[j - 1])) / (station[j] - station[j - 1])
  )
}

export function controlledLine(course, geo, records) {
  const indices = geo.sampleIndices
  const spans = [],
    warnings = []
  for (const v of course.visits)
    for (const s of records) {
      if (s.way !== v.way || Math.max(v.from, v.to) <= s.from || Math.min(v.from, v.to) >= s.to) continue
      const forward = v.from < v.to
      const a = boundary(course, indices, v, forward ? s.from : s.to)
      const b = boundary(course, indices, v, forward ? s.to : s.from)
      const ends = forward ? s.ends : s.ends?.toReversed()
      if (
        s.conflict ||
        s.ambiguous ||
        a == null ||
        b == null ||
        !(b > a) ||
        !['bridge', 'tunnel', 'ford', 'culvert'].includes(s.kind) ||
        ends?.length !== 2 ||
        !ends.every((e, k) => {
          const p = geo.points[Math.round(k ? b : a)]
          return (
            p &&
            Number.isFinite(e[2]) &&
            Math.abs(e[2] - geo.alt - p.y) < 12 &&
            Math.hypot((e[0] - geo.lon) * geo.sx - p.x, (geo.lat - e[1]) * geo.sz - p.z) < 4
          )
        })
      ) {
        warnings.push(s.id + ' · Review crossing evidence or incomplete approaches')
        continue
      }
      spans.push({ a, b, ends, id: s.id, kind: s.kind, lower: s.lower ?? null, clearance: null })
    }
  if (!spans.length) return { warnings }
  spans.sort((x, y) => x.a - y.a)
  const reject = () => ({
    warnings: [...warnings, 'Review overlapping structures or incompatible approach heights'],
  })
  if (spans.some((s, i) => i && spans[i - 1].b >= s.a)) return reject()
  // Insert exact boundaries into the sampled polyline before changing Y.
  const knots = [...new Set([...geo.points.keys(), ...spans.flatMap((s) => [s.a, s.b])])].sort(
    (a, b) => a - b,
  )
  const mapping = new Map(knots.map((k, i) => [k, i]))
  const points = knots.map((k) => {
    const a = geo.points[Math.floor(k)],
      b = geo.points[Math.ceil(k)],
      t = k % 1
    return { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z), y: a.y + t * (b.y - a.y) }
  })
  const metres = [0]
  for (let i = 1; i < points.length; i++) {
    const step = Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z)
    if (!(step > 1e-6)) return reject()
    metres.push(metres.at(-1) + step)
  }
  const fixed = points.map(() => false)
  for (const s of spans) {
    s.first = mapping.get(s.a)
    s.last = mapping.get(s.b)
    if (s.kind === 'ford' || s.kind === 'culvert') continue
    const start = metres[s.first],
      end = metres[s.last]
    const y = s.ends[0][2] - geo.alt,
      slope = (s.ends[1][2] - s.ends[0][2]) / (end - start)
    if (Math.abs(slope) > 0.22) return reject()
    for (let i = s.first; i <= s.last; i++) {
      points[i].y = y + slope * (metres[i] - start)
      fixed[i] = true
    }
    // The standard smoothed DEM can already be rising toward a tunnel
    // roof *outside* the portal. Ease back to ground on both approaches.
    for (const dir of [-1, 1]) {
      const k = dir < 0 ? s.first : s.last
      for (let i = k + dir; points[i] && !fixed[i]; i += dir) {
        const d = Math.abs(metres[k] - metres[i])
        if (d >= 40) break
        const t = d / 40,
          weight = t * t * (3 - 2 * t)
        points[i].y = points[i].y * weight + (1 - weight) * (points[k].y + slope * (metres[i] - metres[k]))
      }
    }
  }
  // Propagate a feasible envelope from each fixed height in both directions.
  // Refuse a correction that would move the road beyond the approach.
  const movable = metres.map(
    (m, i) =>
      !fixed[i] &&
      spans.some(
        (s) => ['bridge', 'tunnel'].includes(s.kind) && m > metres[s.first] - 40 && m < metres[s.last] + 40,
      ),
  )
  const lo = points.map((p, i) => (movable[i] ? -Infinity : p.y))
  const hi = points.map((p, i) => (movable[i] ? Infinity : p.y))
  const limit = (i) => 0.22 * (metres[i] - metres[i - 1])
  for (let i = points.length - 2; i >= 0; i--) {
    if (!movable[i] && !movable[i + 1]) continue
    lo[i] = Math.max(lo[i], lo[i + 1] - limit(i + 1))
    hi[i] = Math.min(hi[i], hi[i + 1] + limit(i + 1))
  }
  for (let i = 0; i < points.length; i++) {
    if (i && (movable[i] || movable[i - 1])) {
      lo[i] = Math.max(lo[i], points[i - 1].y - limit(i))
      hi[i] = Math.min(hi[i], points[i - 1].y + limit(i))
    }
    if (lo[i] > hi[i] + 1e-7) return reject()
    points[i].y = Math.max(lo[i], Math.min(hi[i], points[i].y))
  }
  const samples = measure(points),
    length = samples.at(-1).meters
  const structures = spans.map(({ first, last, kind, id, lower, clearance }) => ({
    id,
    kind,
    lower,
    clearance,
    start: samples[first].meters / length,
    end: samples[last].meters / length,
    evidence: 'structure/' + id,
  }))
  const sampleIndices = indices.map((k) => {
    if (mapping.has(k)) return mapping.get(k)
    let i = mapping.get(Math.floor(k))
    while (knots[i + 1] < k) i++
    return i + (k - knots[i]) / (knots[i + 1] - knots[i])
  })
  // Inserting a boundary shifts indices in the optional fitter's report.
  // Mark the local overrides so they are never credited to raster samples.
  const ranges = []
  if (course.fit?.metrics) {
    let index = 0
    for (const [i, k] of knots.entries()) {
      while (course.fit.ranges[index].last < Math.floor(k)) index++
      const span = spans.find((s) => i >= s.first && i <= s.last)
      const method = fixed[i] ? span.kind : movable[i] ? 'approach' : course.fit.ranges[index].method
      if (ranges.at(-1)?.method === method) ranges.at(-1).last = i
      else ranges.push({ first: i, last: i, method })
    }
  }
  return { points, sampleIndices, structures, warnings, ranges }
}

export async function prepareStructures(course) {
  if (!hasStructures(course)) return course
  const geo = courseGeo(course)
  if (course.fitIndices) geo.sampleIndices = course.fitIndices
  const { points, sampleIndices, structures, warnings, ranges } = controlledLine(course, geo, reviewed)
  const report = warnings.length ? { crossingWarnings: warnings } : {}
  if (!points) return { ...course, ...report }
  const { lon, lat, sx, sz, alt } = geo
  const final = metrics(points)
  return {
    ...course,
    ...report,
    structures,
    structureMetrics: final,
    ...(course.fit?.metrics && { fit: { ...course.fit, metrics: final, ranges } }),
    fitIndices: sampleIndices,
    frozen: { lon, lat, sx, sz, alt, points, route: await digest(course.route) },
  }
}
