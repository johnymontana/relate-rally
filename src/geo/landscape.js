import { download, resolveProviders } from './providers.js'

// This optional response is never mixed with the routable way list.
// Reject partial results and oversize layers atomically.
export function landscapeZones({ elements, remark }) {
  if (remark || !Array.isArray(elements) || elements.length > 500) return []
  const zones = []
  let vertices = 0
  for (const { id, type, tags = {}, geometry } of elements) {
    if (
      type !== 'way' ||
      !Number.isSafeInteger(id) ||
      !Array.isArray(geometry) ||
      geometry.length < 4 ||
      tags.area === 'no'
    )
      continue
    const village = ['village', 'hamlet'].includes(tags.place) && tags.name?.trim()
    if (!village && tags.landuse !== 'forest' && tags.natural !== 'wood') continue
    vertices += geometry.length
    if (vertices > 20000) return []
    if (
      !geometry.every(
        (p) =>
          Number.isFinite(p?.lon) &&
          Math.abs(p.lon) <= 180 &&
          Number.isFinite(p?.lat) &&
          Math.abs(p.lat) <= 85,
      )
    )
      continue
    const ring = geometry.map(({ lon, lat }) => [lon, lat])
    if (ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) continue
    const xs = ring.map((p) => p[0]),
      ys = ring.map((p) => p[1])
    if (Math.max(...xs) - Math.min(...xs) > 180) continue
    zones.push({
      kind: village ? 'village' : 'forest',
      id: 'osm/way/' + id,
      ring,
      bounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    })
  }
  return zones
}

export async function loadLandscape(area, keys, signal, product = resolveProviders(area).landscape[0]) {
  const [w, s, e, n] = area
  if (!product) return []
  const box = [s, w, n, e].map((v) => v.toFixed(7)).join(',')
  const filters = []
  if (keys.includes('forest')) filters.push('["landuse"="forest"]', '["natural"="wood"]')
  if (keys.includes('villages')) filters.push('["place"~"^(village|hamlet)$"]["name"]')
  const query =
    '[out:json][timeout:5][maxsize:4194304];(' +
    filters.map((f) => 'way' + f + '(' + box + ');').join('') +
    ');out geom 501;'
  const response = await download(
    'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(query),
    signal,
    product,
  )
  return landscapeZones(JSON.parse(await response.text()))
}
