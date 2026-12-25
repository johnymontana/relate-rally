import { reverseSide } from './cover.js'
import { compileMaterials } from '../materials.js'
import { measure } from '../graph/course.js'
import { distance } from './presets.js'

// Anchor indices address the saved, draped route in its original order. Never
// snap by coordinate here. One point can occur on two completely different laps.
export function calibrate(course, geo) {
  if (!course.visits?.length) return
  const samples = measure(geo.points)
  const length = samples.at(-1).meters
  const anchors = []
  const visits = course.visits.map((v, visit) => {
    let flat = 0
    for (let i = v.first; i <= v.last; i++) {
      if (i > v.first) flat += distance(course.route[i - 1], course.route[i])
      const index = geo.sampleIndices[i]
      const k = Math.min(samples.length - 2, Math.floor(index))
      const m = samples[k].meters + (index - k) * (samples[k + 1].meters - samples[k].meters)
      anchors[i] = [flat, i === course.route.length - 1 ? length : m]
    }
    for (let i = v.first; i <= v.last; i++)
      anchors[i][0] =
        i === v.last ? v.planarEnd : v.planarStart + (anchors[i][0] / flat) * (v.planarEnd - v.planarStart)
    const start = anchors[v.first][1] / length,
      end = anchors[v.last][1] / length
    const sourceKey = v.way == null ? 'local/link/' + v.link : 'osm/way/' + v.way
    return { ...v, visit, sourceKey, start, end }
  })
  course.linear = {
    version: 1,
    unit: 'm',
    crs: 'OGC:CRS84',
    frame: [geo.lon, geo.lat, geo.alt, geo.sx, geo.sz],
    anchors,
    visits,
  }
  // Only an already matched, directed link may contribute local fractions.
  // Apply them on the source axis before moving to race distance.
  if (course.surfaceClaims)
    course.surfaceClaims = course.surfaceClaims.map((c) => {
      if (!c.local) return c
      const v = visits[c.visit]
      const [a, b] = c.local
      if (!v || !Number.isFinite(a) || !Number.isFinite(b) || a < 0 || a >= b || b > 1)
        throw new Error('Invalid local surface interval ' + c.id)
      const at = (t) =>
        t === 0
          ? v.start
          : t === 1
            ? v.end
            : drivenAt(course.linear, v, v.from + t * (v.to - v.from)) / length
      return { ...c, start: at(a), end: at(b) }
    })
  const { rows, spans } = compileMaterials(course.linear, course.surfaceClaims, course.fictional)
  course.surfaceSpans = spans
  course.materialRows = rows
  if (course.match) {
    const surfaces = { asphalt: 0, gravel: 0, dirt: 0 }
    let inferred = 0
    for (const row of rows) {
      surfaces[row.surface] += row.end - row.start
      if (['inferred', 'unsupported', 'conflict'].includes(row.evidence)) inferred += row.end - row.start
    }
    course.match = { ...course.match, surfaces, inferred }
  }
}

// Both directions interpolate the same piecewise map within a specific visit.
function interpolate({ anchors }, v, column, x) {
  let lo = v.first,
    hi = v.last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (anchors[mid][column] < x) lo = mid
    else hi = mid
  }
  const a = anchors[lo],
    b = anchors[hi]
  const t = (x - a[column]) / (b[column] - a[column])
  return a[1 - column] + t * (b[1 - column] - a[1 - column])
}

export function drivenAt(linear, v, fraction) {
  const t = (fraction - v.from) / (v.to - v.from)
  if (!(t >= 0 && t <= 1)) throw new RangeError('Outside source visit ' + v.visit)
  return interpolate(linear, v, 0, v.planarStart + t * (v.planarEnd - v.planarStart))
}

export function sourceAt(linear, v, m) {
  const x = interpolate(linear, v, 1, m)
  const t = Math.max(0, Math.min(1, (x - v.planarStart) / (v.planarEnd - v.planarStart)))
  return v.from + t * (v.to - v.from)
}

// All constraints use normalized driven ranges. Never merge across a physical
// link, structure, edit, width or material boundary, even on a very short span.
export function partition(linear, length, constraints = []) {
  const cuts = [...new Set(constraints.flatMap((r) => [r.start, r.end]))].sort((a, b) => a - b)
  const sections = []
  for (const v of linear.visits) {
    let start = v.start
    for (const end of [...cuts.filter((c) => c > v.start && c < v.end), v.end]) {
      const count = Math.ceil(((end - start) * length) / 40)
      const a = start
      for (let i = 1; i <= count; i++) {
        const b = i === count ? end : a + ((end - a) * i) / count
        sections.push({
          start,
          end: b,
          visit: v.visit,
          sourceKey: v.sourceKey,
          way: v.way,
          sourceStart: sourceAt(linear, v, start * length),
          sourceEnd: sourceAt(linear, v, b * length),
          width: null,
          cover: 'unknown',
        })
        start = b
      }
    }
  }
  return sections
}

export function flipSection(s) {
  return {
    ...s,
    start: 1 - s.end,
    end: 1 - s.start,
    ...(s.visit != null && { sourceStart: s.sourceEnd, sourceEnd: s.sourceStart }),
    ...(s.treeSide && { treeSide: reverseSide(s.treeSide) }),
    ...(s.bank != null && { bank: -s.bank }),
    ...(s.left != null && { left: s.right, right: s.left }),
  }
}

export function validateLinear({ linear, length, planned, sections, reversed, surfaces }) {
  const check = (ok, where) => {
    if (!ok) throw new Error('Invalid geographic revision at linear.' + where)
  }
  const fraction = (x) => Number.isFinite(x) && x >= 0 && x <= 1
  const close = (a, b) => Math.abs(a - b) < 1e-9
  check(linear.version === 1 && linear.unit === 'm' && linear.crs === 'OGC:CRS84', 'version, unit or CRS')
  const { frame, anchors, visits } = linear
  check(frame.length === 5 && frame.every(Number.isFinite) && frame[3] > 0 && frame[4] > 0, 'frame')
  let last = [-1, -1]
  for (const [i, p] of anchors.entries()) {
    check(p.length === 2 && p.every((n, j) => Number.isFinite(n) && n > last[j]), 'anchors[' + i + ']')
    last = p
  }
  check(anchors[0][0] === 0 && anchors[0][1] === 0 && last[0] === planned && last[1] === length, 'coverage')
  let index = 0
  for (const [i, v] of visits.entries()) {
    check(
      v.visit === i &&
        v.first === index &&
        Number.isInteger(v.last) &&
        v.last > index &&
        v.last < anchors.length &&
        Number.isInteger(v.link) &&
        v.link >= 0 &&
        v.sourceKey === (v.way == null ? 'local/link/' + v.link : 'osm/way/' + v.way) &&
        fraction(v.from) &&
        fraction(v.to) &&
        v.from !== v.to &&
        anchors[index][0] === v.planarStart &&
        anchors[v.last][0] === v.planarEnd &&
        anchors[index][1] / length === v.start &&
        anchors[v.last][1] / length === v.end,
      'visits[' + i + ']',
    )
    index = v.last
  }
  check(index === anchors.length - 1, 'finish')
  let j = 0
  for (const [i, s] of sections.entries()) {
    const v = visits[s.visit]
    const a = reversed ? 1 - s.start : s.start,
      b = reversed ? 1 - s.end : s.end
    while (s.start >= surfaces[j].end) j++
    check(
      v &&
        v.sourceKey === s.sourceKey &&
        v.way === s.way &&
        Math.min(a, b) >= v.start - 1e-12 &&
        Math.max(a, b) <= v.end + 1e-12 &&
        surfaces[j].way === v.way &&
        surfaces[j].end >= s.end &&
        (surfaces[j].surface === v.surface || surfaces[j].evidence.startsWith('material/')) &&
        close(sourceAt(linear, v, a * length), s.sourceStart) &&
        close(sourceAt(linear, v, b * length), s.sourceEnd),
      'sections[' + i + ']',
    )
  }
}
