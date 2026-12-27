import { interiorMetres } from '@johnymontana/spatially-relate'
import { analyzeProfile } from '@johnymontana/spatially-relate/analysis'
import { coverSample } from '../geo/cover.js'
import { inside } from '../geo/roads.js'
import { distance } from '../geo/presets.js'

export const goalNames = {
  hairpins: 'Hairpins',
  climb: 'Sustained climb',
  forest: 'Wooded roads',
  villages: 'Village passes',
  scenic: 'Verified outlooks',
}
export const requestedGoals = (keys) =>
  Object.keys(goalNames).filter((k) => Array.isArray(keys) && keys.includes(k))

// Station all goals in traversal order. A reverse visit or second pass of a
// switchback is a different observation, even if it has identical coordinates.
function union(ranges) {
  return interiorMetres(
    ranges.map(([startM, endM]) => ({ route: 'stage', part: 0, kind: 'inside', startM, endM })),
  )
}
function result(total, ranges, known, fraction, extra = {}) {
  const metres = union(ranges)
  return {
    total,
    known,
    metres,
    ranges: ranges.map(([a, b]) => [a / total, b / total]),
    // Only supported positive evidence contributes. Unknown distance is
    // never included in the numerator or treated as a known negative.
    bonus: 0.8 * Math.min(1, fraction ?? metres / total),
    ...extra,
  }
}
function extend(ranges, a, b) {
  const last = ranges.at(-1)
  if (last && last[1] === a) last[1] = b
  else ranges.push([a, b])
}

export function longestClimb(samples) {
  if (samples.length < 2) return []
  // Integrate the centred 30 m grade onto a distance/elevation profile.
  // The package's smoothM averages endpoint heights, a different filter.
  const origin = samples[0].meters
  const profile = [{ m: origin, x: origin, y: 0, z: 0 }]
  let left = 0,
    right = 0,
    height = 0
  for (let i = 0; i < samples.length - 1; i++) {
    const at = samples[i].meters,
      m = samples[i + 1].meters
    if (m === at) continue
    while (left < i && samples[left + 1].meters <= at - 15) left++
    while (right < samples.length - 1 && samples[right].meters < at + 15) right++
    const slope = (samples[right].y - samples[left].y) / (samples[right].meters - samples[left].meters)
    height += slope * (m - at)
    profile.push({ m, x: m, y: 0, z: height })
  }
  if (profile.length < 2) return []
  const { runs } = analyzeProfile(profile, { grade: 0.02, bridgeM: 20, minimumM: 60 })
  let best
  for (const run of runs)
    if (run.direction === 1 && (!best || run.endM - run.startM > best.endM - best.startM)) best = run
  return best ? [[best.startM, best.endM]] : []
}

export function drivingGoals(keys, samples, calls, realHeight = true) {
  const total = samples.at(-1).meters
  const goals = {}
  if (keys.includes('hairpins')) {
    const ranges = calls
      .filter((c) => c.grade === 1)
      .map((c) => {
        const at = samples[c.seq].meters
        return [Math.max(0, at - 24), Math.min(total, at + 24)]
      })
    goals.hairpins = result(total, ranges, total, ranges.length / 3, { count: ranges.length })
  }
  if (keys.includes('climb'))
    goals.climb = result(total, realHeight ? longestClimb(samples) : [], realHeight ? total : 0)
  return goals
}

// Stage geography has already selected the current direction and removed
// obstructed views. Never promote modeled windows into confirmed coverage.
export function outlookGoal(total, windows = []) {
  const spans = windows
    .filter((w) => w.confirmed === true && (!w.state || w.state === 'visible') && w.direction !== -1)
    .map((w) => [w.start, w.end])
  return result(total, spans, union(spans), 0, { deferred: true })
}

function matches(zones, lon, lat) {
  return zones.filter(
    ({ bounds: [w, s, e, n], ring }) =>
      lon >= w && lon <= e && lat >= s && lat <= n && inside([lon, lat], ring),
  )
}

// At most 22 routes enter this pass. Probe the two sides of each ten-metre
// bin once. A forest on both sides or several encodings earn one interval.
export function landscapeGoals(keys, route, { pack, zones = [] } = {}) {
  const forest = keys.includes('forest'),
    villages = keys.includes('villages')
  const goals = {}
  if (!forest && !villages) return goals
  const wooded = [],
    known = [],
    settled = [],
    ids = new Set(),
    forestIds = new Set()
  const woods = zones.filter((z) => z.kind === 'forest')
  const towns = zones.filter((z) => z.kind === 'village')
  const offsets = [0]
  for (let i = 1; i < route.length; i++) offsets.push(offsets[i - 1] + distance(route[i - 1], route[i]))
  const total = offsets.at(-1)
  let i = 1
  for (let a = 0; a < total; a += 10) {
    const b = Math.min(a + 10, total)
    const mid = (a + b) / 2
    while (i < route.length - 1 && offsets[i] < mid) i++
    const [x, y] = route[i - 1],
      [u, v] = route[i]
    const d = offsets[i] - offsets[i - 1]
    if (!d) continue
    const t = (mid - offsets[i - 1]) / d
    const lon = x + (u - x) * t,
      lat = y + (v - y) * t
    if (villages) {
      const found = matches(towns, lon, lat)
      if (found.length) extend(settled, a, b)
      for (const z of found) ids.add(z.id)
    }
    if (!forest) continue
    const sx = 111320 * Math.cos((lat * Math.PI) / 180)
    let trees = false,
      valid = true
    for (const side of [-12, 12]) {
      const px = lon + (side * (v - y) * 111132) / (d * sx),
        py = lat - (side * (u - x) * sx) / (d * 111132)
      const found = matches(woods, px, py)
      for (const z of found) forestIds.add(z.id)
      const kind = found.length ? 'forest' : pack ? coverSample(pack, px, py, 3).kind : 'unknown'
      trees ||= kind === 'forest'
      valid &&= kind !== 'unknown'
    }
    if (trees) extend(wooded, a, b)
    if (trees || valid) extend(known, a, b)
  }
  if (forest)
    goals.forest = result(total, wooded, union(known), undefined, {
      source: pack ? 'IGN canopy estimate' : 'OSM forest',
      ids: [...forestIds],
    })
  if (villages) {
    // Reward stable, continuous passes, not fragmented polygons or POIs.
    const passes = settled.filter(([a, b]) => b - a >= 60)
    goals.villages = result(total, passes, union(settled), Math.min(1, passes.length), {
      count: passes.length,
      source: 'OSM settlement',
      ids: [...ids],
    })
  }
  return goals
}

export function scoreGoals(score, goals) {
  const bonus = Object.values(goals).reduce((sum, g) => sum + g.bonus, 0)
  return { ...score, goals, base: score.loss, loss: score.loss - bonus }
}
export const orderGoals = (a, b) => a.loss - b.loss || b.confidence - a.confidence || a.id - b.id
