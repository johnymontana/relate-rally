import { clip, inside } from './roads.js'
import aerial from './aerial-index.json' with { type: 'json' }

export const corridorRadius = 50

// The package buffers metric coordinates. Tile edges are pixel boundaries,
// measured east and north in the same tangent frame as the stage.
export function corridorTiles(store, geo, index = aerial, radius = corridorRadius) {
  if (geo.points.length < 2 || geo.points.length > 4096) return []
  const geometry = { type: 'LineString', coordinates: geo.points.map((p) => [p.x, -p.z]) }
  const polygons = store.corridor({ frame: 'rally', geometry }, radius).coordinates
  const {
    bounds: [w, s, e, n],
    cols,
    rows,
  } = index
  const x = (i) => (w - geo.lon + ((e - w) * i) / cols) * geo.sx
  const y = (j) => (n - geo.lat - ((n - s) * j) / rows) * geo.sz
  const ids = []
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const left = x(i),
        right = x(i + 1),
        top = y(j),
        bottom = y(j + 1)
      const box = [
        [left, bottom],
        [right, bottom],
        [right, top],
        [left, top],
      ]
      const intersects = (rings) => {
        if (inside(box[0], rings[0]) && !rings.slice(1).some((h) => inside(box[0], h))) return true
        for (const ring of rings) {
          for (let k = 1; k < ring.length; k++) {
            const a = ring[k - 1],
              b = ring[k]
            if (
              Math.max(a[0], b[0]) < left ||
              Math.min(a[0], b[0]) > right ||
              Math.max(a[1], b[1]) < bottom ||
              Math.min(a[1], b[1]) > top
            )
              continue
            if (clip(a, b, box).length) return true
          }
        }
        return false
      }
      if (polygons.some(intersects)) ids.push(j * cols + i)
    }
  return ids
}
