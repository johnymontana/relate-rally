import index from './aerial-index.json' with { type: 'json' }
import summit from './m70.json' with { type: 'json' }

// Manual roof picks in the full, pinned 2560 x 1536 frame, pixel centres
// numbered from zero. BD TOPO footprints were not used to warp the photo.
const picks = [
  ['BATIMENT0000000328055974', 0, 1843, 1074],
  ['BATIMENT0000000328055978', 3, 1797, 870],
  ['BATIMENT0000000328055979', 5, 1932, 884],
  ['BATIMENT0000000328055997', 6, 1826, 827],
  ['BATIMENT0000002008995972', 3, 1542, 1116],
  ['BATIMENT0000002008995970', 10, 1766, 920],
]
const release = 'aa329d7a437c48b56b4d8b03b3197feb010be57fa749f72ee95b8e374fa1851a'
export function controls(bounds = index.bounds) {
  const [w, s, e, n] = bounds
  return picks.map(([id, vertex, col, row]) => {
    const [lon, lat] = summit.buildings.find((b) => b.id === id).ring[vertex]
    const x = col + 0.5 - ((lon - w) * 2560) / (e - w),
      y = row + 0.5 - ((n - lat) * 1536) / (n - s)
    return {
      id,
      vertex,
      col,
      row,
      pixels: Math.hypot(x, y),
      metres: Math.hypot(
        (x * (e - w) * 111320 * Math.cos((lat * Math.PI) / 180)) / 2560,
        (y * (n - s) * 111132) / 1536,
      ),
    }
  })
}

// The controls cover the summit mosaic, not every optional viewport.
// Verify the crop separately. Retain missing tiles as transparent holes.
export function registered(detail) {
  if (
    !detail?.canvas ||
    detail.release !== release ||
    release !== index.sha256 ||
    !Array.isArray(detail.ids) ||
    !detail.ids.length ||
    detail.ids.length > index.tiles.length ||
    new Set(detail.ids).size !== detail.ids.length ||
    detail.cloudy ||
    detail.missing ||
    detail.ids.some((id) => !Number.isInteger(id) || !index.tiles[id])
  )
    return false
  const [w, s, e, n] = index.bounds
  const left = Math.min(...detail.ids.map((id) => id % index.cols))
  const top = Math.min(...detail.ids.map((id) => Math.floor(id / index.cols)))
  const width = 1 + Math.max(...detail.ids.map((id) => id % index.cols)) - left
  const height = 1 + Math.max(...detail.ids.map((id) => Math.floor(id / index.cols))) - top
  if (detail.canvas.width !== width * index.tile || detail.canvas.height !== height * index.tile) return false
  const expected = [
    w + ((e - w) * left) / index.cols,
    n - ((n - s) * (top + height)) / index.rows,
    w + ((e - w) * (left + width)) / index.cols,
    n - ((n - s) * top) / index.rows,
  ]
  return (
    expected.every((x, i) => Math.abs(x - detail.bounds?.[i]) < 1e-9) &&
    controls().every((c) => c.metres <= 3)
  )
}

// Reject mostly transparent, blank, or nearly white low-chroma responses.
// Bright snow may also fail closed. This is not a cloud classification.
export function usability(rgba) {
  if (!rgba?.length || rgba.length % 4) return 'missing'
  let valid = 0,
    bright = 0,
    min = 255,
    max = 0
  const count = rgba.length / 4
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i],
      g = rgba[i + 1],
      b = rgba[i + 2]
    if (rgba[i + 3] < 128) continue
    valid++
    const lum = (r + 2 * g + b) / 4
    if (lum > 222 && Math.max(r, g, b) - Math.min(r, g, b) < 25) bright++
    min = Math.min(min, lum)
    max = Math.max(max, lum)
  }
  if (valid < count * 0.75) return 'missing'
  if (bright > valid * 0.65) return 'bright'
  return max - min < 5 ? 'blank' : 'usable'
}

let probe
export function imageQuality(canvas) {
  if (!probe) {
    probe = document.createElement('canvas')
    probe.width = probe.height = 16
  }
  const ctx = probe.getContext('2d', { willReadFrequently: true })
  ctx.clearRect(0, 0, 16, 16)
  ctx.drawImage(canvas, 0, 0, 16, 16)
  return usability(ctx.getImageData(0, 0, 16, 16).data)
}

export function imageProfile(source, bounds, canvas) {
  const [w, s, e, n] = bounds
  return {
    pitchX: ((e - w) * 111320 * Math.cos(((s + n) * Math.PI) / 360)) / canvas.width,
    pitchY: ((n - s) * 111132) / canvas.height,
    frame: 'OGC:CRS84',
    pixel: 'center',
    capture: source.includes('2017') ? '2017' : null,
    resampling: 'WMS source resampling unknown · mipmapped linear display',
    mask: '16 × 16 blank and brightness screen · provider cloud mask unavailable',
  }
}
