// One private comparison. Neither histories nor scores leave this module
// in a candidate, preference, course payload or planner request.
import { courseGeo } from '../drive.js'
import { calibrate } from '../geo/references.js'
import { drape } from '../geo/index.js'
import { turiniPresets as presets } from '../geo/presets.js'
import { measure, paceNotes } from './course.js'
import { comparisonKey } from './revision.js'
import { practiceCourses } from './storage.js'
import { setupFields, completedRuns } from './telemetry.js'

export function bends(course) {
  if (course.fictional || course.terrain?.fictional) return []
  const geo = courseGeo(course)
  const data = { ...course }
  if (!course.facts && course.visits?.length) {
    if (course.fitIndices) geo.sampleIndices = course.fitIndices
    calibrate(data, geo)
  }
  const points = measure(geo.points),
    length = points.at(-1).meters
  const spans = data.surfaceSpans?.length ? data.surfaceSpans : [{ surface: data.surface, end: 1 }]
  return paceNotes(points)
    .map(({ seq, direction, grade }, call) => {
      const apex = points[seq]
      if (direction === 'finish' || apex.meters < 20) return null
      let j = seq - 1
      while (j > 0 && points[j].meters > apex.meters - 35) j--
      const start = points[j]
      const slope = (apex.y - start.y) / (apex.meters - start.meters)
      const span = spans.findIndex((s) => apex.meters <= s.end * length)
      const surface = spans[span]?.surface
      if (
        !Number.isFinite(slope) ||
        !['asphalt', 'gravel', 'dirt'].includes(surface) ||
        (span > 0 && spans[span - 1].end * length > start.meters)
      )
        return null
      const approach = slope < -0.03 ? 'downhill' : slope > 0.03 ? 'uphill' : 'level'
      return {
        call,
        span,
        meters: apex.meters,
        direction,
        grade,
        surface,
        approach,
        // Clip the actual driven line, including fitted terrain and repeated visits.
        line: points.slice(j, seq + 1).map((p) => [geo.lat - p.z / geo.sz, geo.lon + p.x / geo.sx]),
      }
    })
    .filter(Boolean)
}

const incidents = { locks: 'brake lock', impacts: 'impact', off: 'off-road excursion' }
const compatible = (a, b) => setupFields.every((k) => a?.[k] !== undefined && a[k] === b[k])

export function patterns(course, key, runs, settings) {
  if (comparisonKey(course.id, course.manifest) !== key || !Array.isArray(runs)) return []
  const current = runs
    .slice(-8)
    .filter(
      (r) =>
        Number.isFinite(r?.seconds) &&
        r.seconds > 0 &&
        Array.isArray(r.corners) &&
        compatible(r.controls, settings) &&
        ['touch', 'gamepad', 'keyboard'].includes(r.controls.device),
    )
  if (current.length < 2) return []
  const calls = new Map(bends(course).map((b) => [b.call, b]))
  const groups = new Map()
  for (const run of current) {
    const seen = new Set()
    for (const c of run.corners) {
      const b = calls.get(c?.call)
      if (
        !b ||
        !c.near ||
        !Number.isFinite(c.meters) ||
        Math.abs(c.meters - b.meters) > 0.05 ||
        c.direction !== b.direction ||
        c.grade !== b.grade ||
        c.surface !== b.surface ||
        c.span !== b.span
      )
        continue
      for (const [field, limit] of [
        ['locks', 3],
        ['impacts', 1],
        ['off', 4],
      ]) {
        if (!Number.isSafeInteger(c[field]) || c[field] < limit) continue
        const id = [b.call, run.controls.device, field].join('/')
        if (seen.has(id)) continue
        seen.add(id)
        const { direction, grade, surface, approach } = b
        const group = groups.get(id) ?? {
          direction,
          grade,
          surface,
          approach,
          incident: incidents[field],
          runs: 0,
        }
        group.runs++
        groups.set(id, group)
      }
    }
  }
  return [...groups.values()].filter((p) => p.runs >= 2)
}

export function recommend(options, patterns) {
  if (!patterns.length || !Number.isFinite(options[0]?.selection?.loss)) return null
  let best
  for (const [index, option] of options.entries()) {
    const loss = option.selection?.loss
    if (!Number.isFinite(loss)) continue
    const corners = bends(option)
    for (const p of patterns) {
      const match = corners.filter(
        (b) =>
          b.direction === p.direction &&
          b.grade === p.grade &&
          b.approach === p.approach &&
          b.surface === p.surface,
      )
      if (!match.length) continue
      const bonus = Math.min(0.5, 0.2 + 0.05 * p.runs + 0.05 * (match.length - 1))
      const score = loss - bonus
      if (score > options[0].selection.loss + 1e-9 || (best && score >= best.score)) continue
      best = { index, score, bonus, pattern: p, bends: match.slice(0, 3) }
    }
  }
  return best ?? null
}

async function localPatterns(settings, active, area) {
  const rows = await practiceCourses()
  const matches = []
  // Never fetch a terrain pack as a side effect of inspecting coaching.
  const local = area?.pack ? presets.map((p) => ({ id: p.id, comparison: p.id, preset: p })) : []
  for (const { id, comparison, preset } of [...rows, ...local]) {
    if (!active()) return []
    const runs = await completedRuns(comparison)
    if (!active()) return []
    if (runs.length < 2) continue
    try {
      const course = preset
        ? { ...preset, route: drape(preset.route, area.terrain) }
        : await practiceCourses(id)
      if (course && active()) matches.push(...patterns(course, comparison, runs, settings))
    } catch {
      // Missing or damaged history never blocks a route.
    }
  }
  return matches
}

export async function practise(options, settings, active, read = localPatterns) {
  const allowed = () => settings.telemetry === true && active()
  if (!allowed()) return null
  const history = await read(settings, allowed, options[0])
  return allowed() ? recommend(options, history) : null
}
