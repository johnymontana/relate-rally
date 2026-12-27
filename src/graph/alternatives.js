import { diverseRoutes } from '@johnymontana/spatially-relate/analysis'

// A physical link is already clipped to the selected polygon and unique in
// the planner graph. Use fractions of that link, including a trimmed finish.
export function coverage(path, edges, length) {
  const spans = []
  let remaining = length
  for (const [i, id] of path.links.entries()) {
    const edge = edges[id]
    const used = Math.min(remaining, edge.meters)
    if (used <= 0) break
    const start = path.vertices[i] === edge.a ? 0 : 1
    const end = start ? 1 - used / edge.meters : used / edge.meters
    if (start !== end) spans.push({ key: String(id), level: edge.level, start, end, lengthM: edge.meters })
    remaining -= used
  }
  return spans
}

export function sharedMetres(a, b) {
  // Only compare with earlier choices. A full pool matrix is quadratic.
  // Rally requires distinct metres on the shorter route of each pair.
  const { matrix } = diverseRoutes([
    { id: 'a', score: 1, spans: a },
    { id: 'b', score: 0, spans: b },
  ])
  return matrix[0][1].sharedM
}

// Preserve the default winner. A shortened subroute or a different start
// on one continuous road should not occupy a comparison slot.
export function shortlist(ranked, paths, courses, edges) {
  const chosen = []
  const degree = new Map()
  for (const e of edges) for (const k of [e.a, e.b]) degree.set(k, (degree.get(k) ?? 0) + 1)
  const single =
    [...degree.values()].filter((d) => d === 1).length === 2 && ![...degree.values()].some((d) => d > 2)
  for (const score of ranked) {
    const { id } = score
    const length = courses[id].meters
    if (chosen.length && length < chosen[0].length * 0.6) continue
    const spans = coverage(paths[id], edges, length)
    const shared = chosen.map((c) => sharedMetres(c.spans, spans))
    if (
      shared.some((m, i) => {
        const shorter = Math.min(chosen[i].length, length)
        return m > shorter * 0.75 || shorter - m < 120
      })
    )
      continue
    chosen.push({ score, spans, shared, length })
    if (single || chosen.length === 3) break
  }
  return chosen
}
