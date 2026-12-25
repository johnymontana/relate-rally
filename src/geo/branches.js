import { distance } from './presets.js'

// Retain only short, outward-facing stubs. Neither accidental XY crossings,
// artificial split nodes nor the unraced tail of a trimmed link are forks.
export function approaches({ nodes, edges }, path, visits) {
  const raced = new Set(path.links)
  const junctions = new Map()
  for (const [i, v] of visits.entries()) {
    const edge = edges[v.link]
    const add = (node, anchor) => {
      const key = nodes[node]?.key
      if (key == null || !/^\d+$/.test(key)) return
      junctions.set(node, { junction: String(key), anchor, level: edge.level ?? 0 })
    }
    add(path.vertices[i], v.first)
    if (v.planarEnd - v.planarStart >= edge.meters - 1e-4) add(path.vertices[i + 1], v.last)
  }
  const result = []
  for (const edge of edges) {
    if (raced.has(edge.id) || edge.wayId == null) continue
    for (const node of [edge.a, edge.b]) {
      const j = junctions.get(node)
      if (!j || j.level !== (edge.level ?? 0)) continue
      const points = node === edge.a ? edge.line : edge.line.slice().reverse()
      const line = [points[0]]
      let remaining = 45
      for (let k = 1; k < points.length; k++) {
        const a = points[k - 1],
          b = points[k]
        const d = distance(a, b)
        if (d >= remaining) {
          line.push(a.map((x, i) => x + ((b[i] - x) * remaining) / d))
          break
        }
        line.push(b)
        remaining -= d
      }
      const radius = edge.carriageway ? Math.max(1, Math.min(6, edge.carriageway / 2)) : 2.4
      result.push({
        ...j,
        id: 'osm/way/' + edge.wayId + '/' + j.junction + '/' + (node === edge.a ? 'out' : 'in'),
        kind: 'branch',
        line,
        radius,
        surface: edge.surface,
      })
    }
  }
  return result.sort((a, b) => a.id.localeCompare(b.id))
}
