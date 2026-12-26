import { drivenAt, sourceAt } from './references.js'
import { refreshDistances } from './proximity.js'
import { reverseFacts } from '../graph/facts.js'
import { measure, reverseSurfaces } from '../graph/course.js'
import { courseGeo } from '../drive.js'
import { mappedMaterials } from '../materials.js'

const conflict =
  'Review needed. A road or building has changed, split or appears more than once. The current draft is unchanged.'
const prefix = 'material/player/'
const eps = 1e-10
const forward = (f) => (f.reversed ? reverseFacts(f) : f)
function baseline(course) {
  if (course.corrections) return course.corrections.base
  const { sections, surfaces, stations, views, parts, buildings, outlooks } = forward(course.facts)
  const spans = course.surfaceSpans ?? [{ surface: course.surface, end: 1 }]
  return {
    sections,
    surfaces,
    stations,
    views,
    parts,
    buildings,
    outlooks,
    spans: course.facts.reversed ? reverseSurfaces(spans) : spans,
    shares: course.match?.surfaces,
    inferred: course.match?.inferred,
    proximity: course.pilot?.proximity,
  }
}

// Save each visit independently, including its physical source interval.
// During replay the original cuts always refer to the forward driving axis.
export function rangeEdit(course, { kind, value, start, end, all = false }) {
  const { linear, length, reversed } = course.facts
  if (!linear || ![start, end].every(Number.isFinite) || start < 0 || end > length || end - start < 1)
    throw Error('Choose at least one metre inside the course, with the start before the end.')
  if (
    kind === 'surface'
      ? !Object.hasOwn(mappedMaterials, value)
      : kind === 'width'
        ? !Number.isFinite(value) || value < 2.4 || value > 12
        : kind !== 'lock'
  )
    throw Error('Choose a surface or enter a width between 2.4 and 12 m.')
  const a = reversed ? 1 - end / length : start / length,
    b = reversed ? 1 - start / length : end / length
  const spans = []
  for (const v of linear.visits) {
    const low = Math.max(v.start, a),
      high = Math.min(v.end, b)
    if (high - low < eps) continue
    const from = sourceAt(linear, v, low * length),
      to = sourceAt(linear, v, high * length)
    spans.push({ visit: v.visit, key: v.sourceKey, from, to, start: low, end: high })
  }
  if (!spans.length || (all && spans.some((s) => linear.visits[s.visit].way == null))) throw Error(conflict)
  return { kind, value, all, spans }
}

export function buildingEdit(course, id, east, north, hide) {
  const b = baseline(course).buildings.find((b) => b.id === id)
  if (!b) throw Error(conflict)
  if (
    !hide &&
    (b.holes?.length ||
      b.faces?.length ||
      ![east, north].every(Number.isFinite) ||
      Math.hypot(east, north) > 10 ||
      Math.hypot(east, north) < 0.01)
  )
    throw Error('Move a simple building by up to 10 m, or hide it.')
  return { kind: hide ? 'hide' : 'move', id, ring: b.ring, east: hide ? 0 : east, north: hide ? 0 : north }
}

function transfer(facts, span) {
  const { linear, length } = facts
  const lo = Math.min(span.from, span.to),
    hi = Math.max(span.from, span.to)
  return linear.visits.flatMap((v) => {
    if (v.sourceKey !== span.key || v.way == null) return []
    const a = Math.max(lo, Math.min(v.from, v.to)),
      b = Math.min(hi, Math.max(v.from, v.to))
    if (b - a < eps) return []
    const from = v.from < v.to ? a : b,
      to = v.from < v.to ? b : a
    const m = (f) => (f === v.from ? v.start : f === v.to ? v.end : drivenAt(linear, v, f) / length)
    return [{ visit: v.visit, key: v.sourceKey, from, to, start: m(from), end: m(to) }]
  })
}

function locator(course) {
  const geo = courseGeo(course)
  const points = measure(course.facts.reversed ? geo.points.toReversed() : geo.points)
  return (span, t) => {
    const m = (span.start + t * (span.end - span.start)) * points.at(-1).meters
    let lo = 0,
      hi = points.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (points[mid].meters <= m) lo = mid
      else hi = mid
    }
    const a = points[lo],
      b = points[hi]
    const f = (m - a.meters) / (b.meters - a.meters || 1)
    return [geo.lon + (a.x + f * (b.x - a.x)) / geo.sx, geo.lat - (a.z + f * (b.z - a.z)) / geo.sz]
  }
}

// No fuzzy transfer. A newly prepared draft supplies a reviewed target release.
// A gap, a split or multiple matching visits must be resolved by the player.
export function rebaseEdits(previous, current) {
  const edits = previous.corrections?.edits
  if (!edits?.length || !current.facts.linear) throw Error('No saved corrections to compare.')
  const oldPoint = locator(previous),
    newPoint = locator(current)
  return edits.map((edit) => {
    if (edit.id) {
      const b = baseline(current).buildings.find((b) => b.id === edit.id)
      if (!b || JSON.stringify(b.ring) !== JSON.stringify(edit.ring)) throw Error(conflict)
      return buildingEdit(current, edit.id, edit.east, edit.north, edit.kind === 'hide')
    }
    const locked = edit.kind === 'lock'
    let direction
    const spans = edit.spans.map((span) => {
      // Even a second *partial* overlap is a possible second visit.
      const matches = transfer(current.facts, span)
      if (matches.length !== 1) throw Error(conflict)
      const next = matches[0]
      const same = Math.sign(span.from - span.to) === Math.sign(next.from - next.to)
      if (direction !== undefined && direction !== same) throw Error(conflict)
      direction = same
      if (
        Math.abs(span.from - (same ? next.from : next.to)) > eps ||
        Math.abs(span.to - (same ? next.to : next.from)) > eps
      )
        throw Error(conflict)
      const before = previous.facts.linear.visits[span.visit],
        after = current.facts.linear.visits[next.visit]
      const len = (span.end - span.start) * previous.length
      if (
        locked &&
        (!same ||
          before.surface !== after.surface ||
          Math.abs(len - (next.end - next.start) * current.length) > 0.5)
      )
        throw Error(conflict)
      // A stable way ID can survive a realignment or a change of endpoints.
      const steps = Math.max(2, Math.ceil(len / 10))
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const [x, y] = oldPoint(span, t),
          [u, v] = newPoint(next, same ? t : 1 - t)
        const distance = Math.hypot((x - u) * 111320 * Math.cos((y * Math.PI) / 180), (y - v) * 111132)
        if (!(distance <= (locked ? 0.5 : 3))) throw Error(conflict)
      }
      return next
    })
    if (!direction) spans.reverse()
    if (spans.some((s, i) => i && Math.abs(spans[i - 1].end - s.start) > eps)) throw Error(conflict)
    return { ...edit, spans }
  })
}

function split(row, cuts) {
  const end = cuts.filter((x) => x > row.start + eps && x < row.end - eps)
  return [...end, row.end].map((x, i) => ({ ...row, start: i ? end[i - 1] : row.start, end: x }))
}

export async function corrected(course, edits, signal, rejoin = refreshDistances) {
  signal?.throwIfAborted()
  if (edits.length > 32) throw Error('This copy can hold 32 corrections.')
  const base = baseline(course)
  const source = forward(course.facts)
  const facts = {
    ...source,
    observations: source.observations.filter((o) => !o.id.startsWith(prefix)),
    ...Object.fromEntries(
      ['sections', 'surfaces', 'stations', 'views', 'parts', 'buildings', 'outlooks'].map((k) => [
        k,
        base[k],
      ]),
    ),
  }
  const { linear, length } = facts
  const changes = [],
    objects = new Map()
  for (const [i, e] of edits.entries()) {
    if (e.id) {
      objects.set(e.id, e)
      continue
    }
    if (e.kind === 'lock') continue
    for (const s of e.spans) {
      for (const r of e.all ? transfer(facts, s) : [s]) {
        const id = prefix + i + '/' + changes.length
        const v = linear.visits[r.visit]
        if (v.sourceKey !== r.key) throw Error(conflict)
        changes.push({ ...r, id, kind: e.kind, value: e.value })
        facts.observations.push({
          id,
          source: 'game',
          field: e.kind,
          confidence: 'edited',
          unit: e.kind === 'width' ? 'm' : 'category',
          value: e.value,
          method: 'Local correction · ' + (e.all ? 'all matching visits' : 'one visit'),
          start: r.start,
          end: r.end,
          visit: r.visit,
          subject: r.key,
        })
      }
    }
  }
  const cuts = [...new Set(changes.flatMap((r) => [r.start, r.end]))].sort((a, b) => a - b)
  const covering = (kind, row) =>
    changes.findLast((r) => r.kind === kind && r.start <= row.start + eps && r.end >= row.end - eps)
  const spans = []
  const shares = { asphalt: 0, gravel: 0, dirt: 0 }
  let inferred = 0
  if (changes.length) {
    facts.surfaces = base.surfaces
      .flatMap((r) => split(r, cuts))
      .map((row) => {
        const c = covering('surface', row)
        if (c) Object.assign(row, { evidence: c.id, surface: c.value, claims: [c.id, ...(row.claims ?? [])] })
        if (['unsupported', 'inferred', 'conflict'].includes(row.evidence)) inferred += row.end - row.start
        shares[row.surface] += row.end - row.start
        if (spans.at(-1)?.surface === row.surface) spans.at(-1).end = row.end
        else spans.push({ end: row.end, surface: row.surface })
        return row
      })
    facts.sections = base.sections
      .flatMap((r) => split(r, cuts))
      .map((row) => {
        const v = linear.visits[row.visit]
        row.sourceStart = sourceAt(linear, v, row.start * length)
        row.sourceEnd = sourceAt(linear, v, row.end * length)
        const c = covering('width', row)
        if (c)
          Object.assign(row, { width: c.value, left: c.value / 2, right: c.value / 2, widthEvidence: c.id })
        return row
      })
  }
  const geo = courseGeo(course)
  if (course.facts.reversed) geo.points = geo.points.toReversed()
  if (objects.size) {
    facts.buildings = base.buildings.flatMap((b) => {
      const e = objects.get(b.id)
      if (!e) return [b]
      if (e.kind === 'hide') return []
      return [
        { ...b, edited: true, ring: b.ring.map(([x, y]) => [x + e.east / geo.sx, y + e.north / geo.sz]) },
      ]
    })
    // Even another building's view may depend on the moved occluder.
    facts.views = []
    facts.outlooks = []
  }
  const relink = objects.size || facts.sections.length !== base.sections.length
  if (relink && facts.buildings.length) {
    facts.buildings = await rejoin(geo, facts.sections, facts.buildings, signal)
  }
  signal?.throwIfAborted()
  const remaining = new Set(facts.buildings.map((b) => b.id))
  if (relink) {
    facts.parts = base.parts.filter((p) => remaining.has(p.building))
    facts.stations = base.stations.filter((s) => remaining.has(s.building) && !objects.has(s.building))
    facts.views = facts.views.filter((s) => !s.building || remaining.has(s.building))
  }
  const reversed = course.facts.reversed
  const active = reversed ? reverseFacts(facts) : facts
  const live = changes.length ? spans : base.spans
  const result = {
    ...course,
    facts: active,
    surfaceSpans: reversed ? reverseSurfaces(live) : live,
    match: {
      ...course.match,
      surfaces: changes.length ? shares : base.shares,
      inferred: changes.length ? inferred : base.inferred,
    },
  }
  if (course.pilot)
    result.pilot = {
      ...course.pilot,
      sections: active.sections,
      buildings: active.buildings,
      proximity: relink ? 'footprint' : base.proximity,
    }
  if (edits.length) result.corrections = { base, edits }
  else delete result.corrections
  delete result.context
  return result
}
