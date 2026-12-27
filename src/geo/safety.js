import { wrap } from '../drive.js'

// Every safety span has the same contact envelope at either graphics setting.
// Position its inside face one body half-width beyond the physics wall.
export function safetyPlan(road, land) {
  const runs = []
  const n = Math.ceil(road.length / 1.5)
  for (let i = 0; i < n; i++) {
    const start = (road.length * i) / n,
      end = (road.length * (i + 1)) / n
    if (
      start < 3 ||
      end > road.length - 3 ||
      (start < 12 && end > 8) ||
      (start < road.length - 8 && end > road.length - 12)
    )
      continue
    const m = (start + end) / 2
    const bend = wrap(road.at(m + 10).h - road.at(m - 10).h)
    for (const side of [-1, 1]) {
      const edge = (m) => {
        const s = road.crossAt(m)
        return road.point(m, side * ((side < 0 ? s.left : s.right) + s.wall + 1.08 + 0.07))
      }
      const a = edge(start),
        b = edge(end)
      if (land.mask.hit(a, 0.19, b, null)) continue
      const verge = road.point(m, side * (road.widthAt(m, side) + 7))
      const drop = verge.y - land.ground(verge.x, verge.z).y
      if (drop <= 0.9 && Math.abs(bend) <= 0.17) continue
      const chevron =
        Math.abs(bend) > 0.37 &&
        bend * side < 0 &&
        Math.min(i, n - 1 - i) % 10 === 0 &&
        !land.mask.hit(a, 0.62, b, null)
      runs.push({ start, end, a, b, side, chevron, reason: drop > 0.9 ? 'drop' : 'bend' })
    }
  }
  return runs
}

// Resolve both sides before building the scene. The same surveyed terrain,
// section tapers and exclusions apply on every graphics setting. A side
// without a solid rail is still a course limit, marked by the race tape.
export function boundaryPlan(road, course, land) {
  const guards = road.geography?.infrastructure?.length ? safetyPlan(road, land) : null
  const walls = { [-1]: [], 1: [] }
  const rails = new Set()
  const key = (m, side) => m * 2 + (side > 0 ? 1 : 0)
  const structures = road.geography?.structures ?? []
  for (const side of [-1, 1]) {
    const runs = walls[side]
    for (const s of structures)
      if (s.kind === 'bridge' || s.kind === 'tunnel') runs.push({ start: s.start, end: s.end })
    if (guards) {
      for (const g of guards)
        if (g.side === side) runs.push({ start: g.start, end: g.end })
    } else {
      for (let m = -18; m < road.length + 36; m += 3) {
        if (!railNeeded(road, course, land, m, side)) continue
        rails.add(key(m, side))
        runs.push({ start: m, end: m + 3 })
      }
    }
    runs.sort((a, b) => a.start - b.start)
    const merged = []
    for (const { start, end } of runs) {
      const last = merged.at(-1)
      if (last && start <= last.end) last.end = Math.max(last.end, end)
      else merged.push({ start, end })
    }
    walls[side] = merged
  }
  return {
    guards,
    rail: (m, side) => rails.has(key(m, side)),
    at(m, side) {
      return walls[side].some((s) => s.start <= m && m < s.end) ? 'barrier' : 'limit'
    },
    gaps(side) {
      const gaps = []
      let start = 0
      for (const s of walls[side]) {
        if (s.start > start) gaps.push({ start, end: Math.min(road.length, s.start) })
        start = Math.max(start, s.end)
        if (start >= road.length) break
      }
      if (start < road.length) gaps.push({ start, end: road.length })
      return gaps
    },
  }
}

function railNeeded(road, course, land, m, side) {
  if (course === 'malmo') {
    if (m > 878 && m < 929) return false
    return m <= 95 || m >= road.length - 50 || m % 90 < 48 || Math.abs(road.at(m).curvature) > 0.034
  }
  const p = road.point(m, road.railAt(m, side))
  if (course === 'pikes') {
    const out = road.point(m, side * 12)
    return m < 55 || m > road.length - 45 ||
      side * wrap(road.at(m + 12).h - road.at(m - 9).h) < -0.29 ||
      land.ground(out.x, out.z).y < p.y - 1.25
  }
  const q = road.point(m + 3, road.railAt(m + 3, side))
  if (land.mask.hit(p, 0.14, q)) return false
  return m < 45 || Math.abs(wrap(road.at(m + 11).h - road.at(m - 9).h)) > 0.17 ||
    land.ground(p.x + side * Math.cos(p.h) * 7, p.z + side * Math.sin(p.h) * 7).y - p.y < -0.9
}
