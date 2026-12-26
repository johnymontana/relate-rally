import { openRaster } from '@johnymontana/spatially-relate/raster'
import { rasterModule } from '../src/graph/modules.js'

// Independent sample readout on the selected product's regular grid. For
// Turini this is the 10 m background. Fine blocks have a separate benchmark.
export async function checkGrid(geo, terrain, signal) {
  if (terrain.fictional) return { samples: 0 }
  const {
    width,
    height,
    data,
    source,
    bounds: [w, s, e, n],
  } = terrain
  const raster = await openRaster(
    {
      frame: 'rally',
      source,
      layer: 'regional-grid',
      kind: 'ground',
      units: 'm',
      pixel: 'corner',
      datum: 'unverified-' + source,
      width,
      height,
      affine: [
        ((e - w) * geo.sx) / width,
        0,
        (w - geo.lon) * geo.sx,
        0,
        (-(n - s) * geo.sz) / height,
        (n - geo.lat) * geo.sz,
      ],
    },
    { data },
    { rasterWasm: await rasterModule(signal) },
  )
  const points = geo.points.map((p) => [p.x, -p.z])
  const samples = await raster.points({ frame: 'rally', method: 'bilinear', points }, { signal })
  const valid = samples.values.filter((v, i) => samples.valid[i] && Number.isFinite(v))
  return {
    samples: valid.length,
    total: points.length,
    range: valid.length ? [Math.min(...valid), Math.max(...valid)].map((v) => Number(v.toFixed(1))) : null,
  }
}
