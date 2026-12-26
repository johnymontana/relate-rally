import { measure, paceNotes } from '../graph/course.js'

// Horizontal stations are immutable. Add observations inside existing edges
// at sharp bends and grade changes without taking a shortcut across an apex.
const run = (a, b) => Math.hypot(b.x - a.x, b.z - a.z)
const slope = (a, b) => (b.y - a.y) / run(a, b)
const heading = (a, b) => Math.atan2(b.z - a.z, b.x - a.x)
const turn = (a, b, c) => Math.acos(Math.cos(heading(b, c) - heading(a, b)))
const limit = (v, min, max) => Math.min(max, Math.max(min, v))
export const verticalFrame = 'turini-ign-mnt'
// Only the same pinned grid can share this local frame. Its absolute datum
// has not been established for combining external observations.
export function adaptive(geo) {
  const mapping = [],
    points = []
  const dense = geo.points.map(
    (p, i, a) =>
      i > 0 &&
      i + 1 < a.length &&
      (turn(a[i - 1], p, a[i + 1]) > 0.07 || Math.abs(slope(p, a[i + 1]) - slope(a[i - 1], p)) > 0.012),
  )
  for (const [i, p] of geo.points.entries()) {
    mapping.push(points.length)
    points.push(p)
    const q = geo.points[i + 1]
    if (q && (dense[i] || dense[i + 1]) && run(p, q) > 1.8)
      points.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 })
  }
  if (points.length > 6800) throw Error('Profile exceeds sample limit')
  return {
    ...geo,
    points,
    sampleIndices: geo.sampleIndices.map((t) => {
      const k = Math.min(Math.floor(t), mapping.length - 2)
      return mapping[k] + (t - k) * (mapping[k + 1] - mapping[k])
    }),
  }
}

export function metrics(points) {
  const samples = measure(points)
  let climb = 0,
    descent = 0,
    maxGrade = 0,
    jump = 0,
    prior = 0,
    curvature = 0
  let bottom = Infinity,
    top = -Infinity
  for (const [i, p] of points.entries()) {
    bottom = Math.min(bottom, p.y)
    top = Math.max(top, p.y)
    if (!i) continue
    const a = points[i - 1],
      grade = slope(a, p)
    climb += Math.max(0, p.y - a.y)
    descent += Math.max(0, a.y - p.y)
    maxGrade = Math.max(maxGrade, Math.abs(grade))
    if (i > 1) {
      jump = Math.max(jump, Math.abs(grade - prior))
      curvature = Math.max(curvature, (2 * turn(points[i - 2], a, p)) / (run(points[i - 2], a) + run(a, p)))
    }
    prior = grade
  }
  return {
    length: samples.at(-1).meters,
    climb,
    descent,
    maxGrade,
    jump,
    curvature,
    bottom,
    top,
    turns: paceNotes(samples).length - 1,
  }
}

// Project proposed heights into the feasible grade envelopes of fixed
// controls in both directions. Reject conflicting controls as a unit.
function constrain(values, fixed, metres, points, methods) {
  const low = values.map((v, i) => (fixed[i] ? v : points[i].y - (methods[i] === 'standard' ? 0.12 : 1.5)))
  const high = values.map((v, i) => (fixed[i] ? v : points[i].y + (methods[i] === 'standard' ? 0.12 : 1.5)))
  for (let i = values.length - 2; i >= 0; i--) {
    const cap = 0.22 * (metres[i + 1] - metres[i])
    low[i] = Math.max(low[i], low[i + 1] - cap)
    high[i] = Math.min(high[i], high[i + 1] + cap)
  }
  const y = []
  for (let i = 0; i < values.length; i++) {
    if (i) {
      const cap = 0.22 * (metres[i] - metres[i - 1])
      low[i] = Math.max(low[i], y[i - 1] - cap)
      high[i] = Math.min(high[i], y[i - 1] + cap)
    }
    if (low[i] > high[i] + 1e-7) throw Error('Conflicting elevation controls')
    y.push(limit(values[i], low[i], high[i]))
  }
  return y
}

// The control indices address the adaptive line. Never substitute a canopy,
// surface model, water surface or valley floor for an engineered road.
export function fitProfile(geo, samples, { controls = [], structures = [] } = {}) {
  const { points, alt } = geo,
    { band, valid, values } = samples
  if (
    band.kind !== 'ground' ||
    band.datum !== verticalFrame ||
    band.units !== 'm' ||
    values.length !== points.length ||
    valid.length !== points.length
  )
    return null
  const metres = [0]
  for (let i = 1; i < points.length; i++) {
    const d = run(points[i - 1], points[i])
    if (!(d > 0)) throw Error('Collapsed driving sample')
    metres.push(metres.at(-1) + d)
  }
  const n = points.length
  const fixed = Array(n).fill(false)
  const methods = Array(n).fill('ground')
  let y = points.map((p, i) => {
    const h = values[i] - alt
    if (!valid[i] || !Number.isFinite(h) || Math.abs(h - p.y) > 1.5) return null
    return h
  })
  for (const c of controls) {
    if (
      c.datum !== band.datum ||
      c.units !== 'm' ||
      c.confirmed !== true ||
      !['road', 'deck', 'tunnel'].includes(c.kind) ||
      !Number.isFinite(c.elevation) ||
      !Number.isInteger(c.index) ||
      !points[c.index] ||
      fixed[c.index]
    )
      return null
    y[c.index] = c.elevation - alt
    fixed[c.index] = true
    methods[c.index] = c.kind
  }
  for (const { start, end, kind } of structures) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      end >= n ||
      end <= start ||
      !['deck', 'tunnel'].includes(kind) ||
      methods[start] !== kind ||
      methods[end] !== kind
    )
      return null
    let a = start
    for (let b = a + 1; b <= end; b++) {
      if (!fixed[b]) continue
      if (methods[b] !== kind) return null
      for (let i = a + 1; i < b; i++) {
        y[i] = y[a] + ((y[b] - y[a]) * (metres[i] - metres[a])) / (metres[b] - metres[a])
        methods[i] = kind
        fixed[i] = true
      }
      a = b
    }
  }
  // Short internal holes may borrow two observed endpoints. Retain the
  // original profile over longer or open holes, never extrapolate a control.
  for (let i = 0; i < n; ) {
    if (y[i] != null) {
      i++
      continue
    }
    const a = i - 1
    while (i < n && y[i] == null) i++
    const fill = a >= 0 && i < n && metres[i] - metres[a] <= 8
    for (let j = a + 1; j < i; j++) {
      y[j] = fill ? y[a] + ((y[i] - y[a]) * (metres[j] - metres[a])) / (metres[i] - metres[a]) : points[j].y
      methods[j] = fill ? 'interpolated' : 'standard'
    }
  }
  if (!methods.includes('ground') && !controls.length) return null
  // Fade corrections into unsupported spans instead of creating a sudden
  // grade change at the last trusted pixel of a steep cut.
  const gap = methods.map((m) => (m === 'standard' ? 0 : Infinity))
  for (let i = 1; i < n; i++) gap[i] = Math.min(gap[i], gap[i - 1] + metres[i] - metres[i - 1])
  for (let i = n - 2; i >= 0; i--) gap[i] = Math.min(gap[i], gap[i + 1] + metres[i + 1] - metres[i])
  y = y.map((v, i) => (fixed[i] ? v : points[i].y + Math.min(1, gap[i] / 20) * (v - points[i].y)))
  // Smooth in horizontal metres. A straight grade should stay straight even
  // where successive sample spacings differ.
  for (let pass = 0; pass < 18; pass++) {
    y = y.map((v, i) => {
      if (!i || i === n - 1 || fixed[i]) return v
      const f = (metres[i] - metres[i - 1]) / (metres[i + 1] - metres[i - 1])
      return 0.5 * v + 0.5 * (y[i - 1] * (1 - f) + y[i + 1] * f)
    })
    y = constrain(y, fixed, metres, points, methods)
  }

  if (y.some((v, i) => !Number.isFinite(v) || (!controls.length && Math.abs(v - points[i].y) > 1.5)))
    return null
  const ranges = []
  for (const [i, method] of methods.entries()) {
    if (method !== ranges.at(-1)?.method) ranges.push({ first: i, last: i, method })
    else ranges.at(-1).last = i
  }
  const fitted = points.map((p, i) => ({ ...p, y: y[i] }))
  return { points: fitted, ranges, metrics: metrics(fitted) }
}
