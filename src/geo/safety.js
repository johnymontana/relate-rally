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
