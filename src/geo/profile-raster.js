import { openRaster } from '@johnymontana/spatially-relate/raster'
import { fitProfile } from './profile-fit.js'

export async function sampleProfile(geo, grid, rasterWasm) {
  const { band, size, tiles } = grid
  const raster = await openRaster(
    band,
    {
      readWindow({ x, y, width, height }) {
        const data = new Uint16Array(width * height),
          valid = new Uint8Array(data.length)
        for (let j = 0; j < height; j++)
          for (let i = 0; i < width; i++) {
            const row = y + j,
              col = x + i
            const tile = tiles.get(Math.floor(row / size) * (band.width / size) + Math.floor(col / size))
            if (!tile) continue
            data[j * width + i] = tile[(row % size) * size + (col % size)]
            valid[j * width + i] = 1
          }
        return { data, valid }
      },
    },
    { rasterWasm },
  )
  const samples = await raster.points(
    {
      frame: band.frame,
      method: 'bilinear',
      points: geo.points.map((p) => [p.x, -p.z]),
    },
    { tileSize: 64, cacheTiles: 32, maxBytes: 16 * 1024 * 1024, maxCells: 2000000 },
  )
  const result = fitProfile(geo, samples)
  if (!result) return null
  return { ...result, usage: samples.usage, coverage: samples.coverage }
}
