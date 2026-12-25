import { placesIn } from './buildings.js'
import { sampleHeight } from './terrain.js'

// Send only a small local elevation window, never the whole DEM or save.
export function sightGrid(geo, terrain, buildings) {
  const target = buildings.find((b) => placesIn(b).some((p) => p.point))
  if (!target || !terrain?.tiles || terrain.fictional) return
  const [lon, lat] = placesIn(target).find((p) => p.point).point
  const x = (lon - geo.lon) * geo.sx,
    y = (lat - geo.lat) * geo.sz
  const data = new Float32Array(129 * 129)
  for (let j = 0; j < 129; j++) {
    for (let i = 0; i < 129; i++)
      data[j * 129 + i] = sampleHeight(terrain, lon + ((i - 64) * 2) / geo.sx, lat + ((64 - j) * 2) / geo.sz)
  }
  return { data, x, y, target: target.id, source: terrain.source }
}
