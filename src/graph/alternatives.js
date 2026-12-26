import { interiorMetres } from '@johnymontana/spatially-relate'

// A physical link is already clipped to the selected polygon and unique in
// the planner graph. Express both directions on that link's own metre axis.
export function coverage(path, edges, length) {
  const spans = new Map()
  let remaining = length
  for (const [i, id] of path.links.entries()) {
    const edge = edges[id]
    const used = Math.min(remaining, edge.meters)
    if (used <= 0) break
    const forward = path.vertices[i] === edge.a
    const range = forward ? [0, used] : [edge.meters - used, edge.meters]
    if (!spans.has(id)) spans.set(id, [])
    spans.get(id).push(range)
    remaining -= used
  }
  return spans
}

export function sharedMetres(a, b) {
  let shared = 0
  for (const [id, left] of a) {
    const right = b.get(id)
    if (!right) continue
    const overlaps = []
    for (const [u, v] of left)
      for (const [x, y] of right) {
        const startM = Math.max(u, x),
          endM = Math.min(v, y)
        if (endM > startM) overlaps.push({ route: String(id), part: 0, kind: 'inside', startM, endM })
      }
    if (overlaps.length) shared += interiorMetres(overlaps)
  }
  return shared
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
