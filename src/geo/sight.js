import { placesIn } from './buildings.js'
import { sampleHeight } from './terrain.js'

// Send only a small local elevation window, never the whole DEM or save.
export function sightGrid(geo, terrain, buildings) {
  const target = buildings.find((b) => placesIn(b).some((p) => p.point))
  if (!terrain?.tiles || terrain.fictional) return
  const middle = geo.points[Math.floor(geo.points.length / 2)]
  const [lon, lat] = target
    ? placesIn(target).find((p) => p.point).point
    : [geo.lon + middle.x / geo.sx, geo.lat - middle.z / geo.sz]
  const x = (lon - geo.lon) * geo.sx,
    y = (lat - geo.lat) * geo.sz
  const data = new Float32Array(129 * 129)
  for (let j = 0; j < 129; j++) {
    for (let i = 0; i < 129; i++)
      data[j * 129 + i] = sampleHeight(terrain, lon + ((i - 64) * 2) / geo.sx, lat + ((64 - j) * 2) / geo.sz)
  }
  return { data, x, y, target: target?.id, source: terrain.source }
}
