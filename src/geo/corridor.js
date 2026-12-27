import { planWindows } from '@johnymontana/spatially-relate/raster'
import aerial from './aerial-index.json' with { type: 'json' }

export const corridorRadius = 50

// Invert each axis separately. In 0.5.0 combining the two pixel pitches
// can round exact block contacts out of the window (spatially-relate #251).
function tileCoordinate(value, origin, step) {
  const index = (value - origin) / step
  const edge = Math.round(index)
  return origin + step * edge === value ? edge : index
}

export function corridorTiles(store, geo, index = aerial, radius = corridorRadius) {
  if (geo.points.length < 2 || geo.points.length > 4096) return []
  const geometry = { type: 'LineString', coordinates: geo.points.map((p) => [p.x, -p.z]) }
  const corridor = store.corridor({ frame: 'rally', geometry }, radius)
  const {
    bounds: [w, s, e, n],
    cols,
    rows,
  } = index
  const west = (w - geo.lon) * geo.sx,
    north = (n - geo.lat) * geo.sz
  const dx = ((e - w) * geo.sx) / cols,
    dy = ((s - n) * geo.sz) / rows
  const coordinates = corridor.coordinates.map((rings) =>
    rings.map((ring) => ring.map(([x, y]) => [tileCoordinate(x, west, dx), tileCoordinate(y, north, dy)])),
  )
  const frame = 'summit-tiles'
  const { windows } = planWindows(
    { frame, pixel: 'corner', width: cols, height: rows, affine: [1, 0, 0, 0, 1, 0] },
    { frame, type: 'MultiPolygon', coordinates },
    { blockWidth: 1, blockHeight: 1 },
  )
  return windows.map(({ row, col }) => row * cols + col)
}
