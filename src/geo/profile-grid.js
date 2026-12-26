import { verticalFrame } from './profile-fit.js'

// Gather only fine blocks required by the four-pixel interpolation kernel.
// Missing blocks stay invalid even when a coarse background is present.
export function profileGrid(geo, terrain) {
  if (terrain?.source !== 'IGN LiDAR HD' || !terrain.tiles || terrain.fictional) return null
  const { width, height, size, table, data } = terrain.tiles
  const [w, s, e, n] = terrain.bounds
  const dx = ((e - w) * geo.sx) / width,
    dy = ((n - s) * geo.sz) / height
  const left = (w - geo.lon) * geo.sx,
    top = (n - geo.lat) * geo.sz
  const band = {
    frame: 'rally',
    source: terrain.source,
    layer: 'MNT',
    kind: 'ground',
    units: 'm',
    pixel: 'corner',
    affine: [dx, 0, left, 0, -dy, top],
    scale: 0.05,
    datum: verticalFrame,
    width,
    height,
  }
  const tiles = new Map()
  for (const p of geo.points) {
    const i = Math.floor((p.x - left) / dx - 0.5),
      j = Math.floor((top + p.z) / dy - 0.5)
    for (const col of [i, i + 1])
      for (const row of [j, j + 1]) {
        if (col < 0 || row < 0 || col >= width || row >= height) continue
        const id = Math.floor(row / size) * (width / size) + Math.floor(col / size)
        const offset = table[id]
        if (offset >= 0 && !tiles.has(id)) {
          if (tiles.size >= 400) return null
          tiles.set(id, data.slice(offset, offset + size * size))
        }
      }
  }
  return tiles.size ? { tiles, band, size } : null
}
