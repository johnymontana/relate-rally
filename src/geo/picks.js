import { projectionVisits } from '@johnymontana/spatially-relate/analysis'

// Both pickers project onto a single LineString at one level. A smooth bend
// can have many adjacent interior projections. Keep its local minima, but
// never suppress a return leg that doubles back at the shared vertex.
export function pickVisits(line, point, candidates) {
  const { visits } = projectionVisits(line, point, candidates)
  const points = line.geometry.coordinates
  function continues(a, b) {
    if (!a || !b || b.edge !== a.edge + 1) return false
    const p = points[a.edge],
      q = points[b.edge],
      r = points[b.edge + 1]
    return (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]) > 0
  }
  return visits.filter((hit, i) => {
    const prev = visits[i - 1],
      next = visits[i + 1]
    if (continues(prev, hit) && prev.residualM <= hit.residualM + 1e-7) return false
    return !continues(hit, next) || next.residualM >= hit.residualM - 1e-7
  })
}
