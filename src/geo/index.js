import { download } from './providers.js'
import { imageProfile, imageQuality } from './registration.js'
import { checkedBlob } from './region.js'
import { distance, presets, turiniBounds } from './presets.js'
import { decodeTurini, sampleHeight } from './terrain.js'
export { sampleHeight, presets, turiniBounds }

export async function raster(url, bounds, source, signal, layer, product) {
  const blob = product ? await download(url, signal, product) : await fetchBlob(url, signal)
  return decodeRaster(layer ? await checkedBlob(layer, blob) : blob, bounds, source)
}

async function fetchBlob(url, signal) {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error('Image unavailable')
  return response.blob()
}

async function decodeRaster(blob, bounds, source) {
  const image = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  try {
    canvas.getContext('2d').drawImage(image, 0, 0)
  } finally {
    image.close()
  }
  if (imageQuality(canvas) !== 'usable') throw Error('Insufficient usable imagery')
  return { bounds, source, canvas, profile: imageProfile(source, bounds, canvas) }
}

let local
async function loadTurini() {
  const base = import.meta.env?.BASE_URL ?? '/'
  const [terrain, imagery] = await Promise.all([
    fetch(base + 'geo/turini.dem').then(r => r.blob()).then(blob => checkedBlob('terrain',blob)).then(decodeTurini),
    raster(base + 'geo/turini.jpg', turiniBounds, 'IGN BD ORTHO', undefined,'image').catch(() => undefined),
  ])
  return { terrain, imagery }
}

export function localTerrain() {
  return local ??= loadTurini().catch(error => {
    local = null
    throw error
  })
}

// Keep the original plan geometry, subdividing to sample road grade. Bare-earth
// lidar dips at bridges and rock cuts, so filter isolated pits and limit grade.
export function drape(line, terrain, vertices) {
  const route = []
  for (let i = 1; i < line.length; i++) {
    vertices?.push(route.length)
    const a = line[i - 1], b = line[i]
    const steps = Math.ceil(distance(a, b) / 4.9)
    for (let j = 0; j < steps; j++) {
      const lon = a[0] + (b[0] - a[0]) * j / steps
      const lat = a[1] + (b[1] - a[1]) * j / steps
      route.push([lon, lat, sampleHeight(terrain, lon, lat)])
    }
  }
  vertices?.push(route.length)
  const [x, y] = line.at(-1)
  route.push([x, y, sampleHeight(terrain, x, y)])
  const median = route.map((p, i) => {
    const n = Math.min(i, route.length - 1 - i, 4)
    return route.slice(i - n, i + n + 1).map(q => q[2]).sort((a, b) => a - b)[n]
  })
  for (let i = 1; i < route.length - 1; i++) {
    route[i][2] = (median[i - 1] + median[i] * 2 + median[i + 1]) / 4
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1], b = route[i]
      const max = 0.22 * distance(a, b)
      b[2] = Math.max(a[2] - max, Math.min(a[2] + max, b[2]))
    }
    route.reverse()
  }
  return route
}

export async function defaultStage(id = presets[0].id) {
  const preset = presets.find(s => s.id === id)
  if (!preset) throw new Error('Unknown rally stage')
  if (id === 'malmo') {
    const terrain = {
      bounds: [12.972, 55.601, 13.008, 55.623], width: 2, height: 2,
      data: new Float32Array(4), source: 'Flat harbour datum (estimated)',
    }
    return { ...preset, terrain, route: drape(preset.route, terrain), roadSource: '© OpenStreetMap contributors' }
  }
  if (id === 'pikes') {
    const { pikesTerrain, route } = await import('./pikes.js')
    return { ...preset, route, terrain: await pikesTerrain(), roadSource: '© OpenStreetMap contributors' }
  }
  const data = await localTerrain()
  return { ...preset, ...data, route: drape(preset.route, data.terrain), roadSource: 'OpenStreetMap' }
}

export async function buildStage(polygon, options = {}) {
  const { build } = await import('./build.js')
  return build(polygon, options)
}
