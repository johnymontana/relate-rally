import { terrariumReader } from '@johnymontana/spatially-relate/raster'
import { permitted } from './releases.js'
import { download, resolveProviders, sentinel, mapzen } from './providers.js'
import { raster } from './index.js'
import { distance } from './presets.js'

// Limit the live DEM to about 10 MB per request. Pixel pitch is reported
// separately from the varying survey resolution of each regional source.
function dimensions(bounds, pitch, maxSide) {
  const [west, south, east, north] = bounds
  const w = distance([west, south], [east, south])
  const h = distance([west, south], [west, north])
  const resolution = Math.max(pitch, Math.ceil(Math.max(w, h) / maxSide))
  return { width: Math.ceil(w / resolution), height: Math.ceil(h / resolution), resolution }
}

function ign(bounds, size, layer, format) {
  return (
    'https://data.geopf.fr/wms-r/wms?' +
    new URLSearchParams({
      SERVICE: 'WMS',
      VERSION: '1.3.0',
      REQUEST: 'GetMap',
      LAYERS: layer,
      STYLES: 'normal',
      CRS: 'CRS:84',
      BBOX: bounds.join(','),
      WIDTH: size.width,
      HEIGHT: size.height,
      FORMAT: format,
    })
  )
}

// Read the exact USGS exportImage format requested below. Any other TIFF
// layout should be delegated to a full TIFF decoder or the global DEM.
export function usgsPixels(buffer, width, height) {
  const view = new DataView(buffer)
  const short = (pos) => view.getUint16(pos, true)
  const long = (pos) => view.getUint32(pos, true)
  if (short(0) !== 0x4949 || short(2) !== 42) throw new Error('Expected a little-endian TIFF')
  const ifd = long(4),
    tags = {}
  for (let i = 0; i < short(ifd); i++) {
    const p = ifd + 2 + i * 12
    tags[short(p)] = short(p + 2) === 3 ? short(p + 8) : long(p + 8)
  }
  const tw = tags[322],
    th = tags[323],
    offsets = tags[324]
  if (
    tags[256] !== width ||
    tags[257] !== height ||
    tags[258] !== 32 ||
    tags[259] !== 1 ||
    tags[277] !== 1 ||
    tags[339] !== 3 ||
    !tw ||
    !th ||
    !offsets
  ) {
    throw new Error('Unsupported USGS elevation grid')
  }
  const data = new Float32Array(width * height)
  let i = 0
  for (let y = 0; y < height; y += th) {
    for (let x = 0; x < width; x += tw) {
      const offset = width <= tw && height <= th ? offsets : long(offsets + 4 * i++)
      for (let row = 0; row < Math.min(th, height - y); row++) {
        for (let col = 0; col < Math.min(tw, width - x); col++) {
          data[(y + row) * width + x + col] = view.getFloat32(offset + (row * tw + col) * 4, true)
        }
      }
    }
  }
  return data
}

export async function highResolution(bounds, signal, product = resolveProviders(bounds).terrain[0]) {
  const size = dimensions(bounds, 1, 1536)
  const { width, height } = size
  let data, source
  if (product?.id === 'IGN LiDAR HD') {
    const layer = 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G'
    const buffer = await (
      await download(ign(bounds, size, layer, 'image/x-bil;bits=32'), signal, product)
    ).arrayBuffer()
    data = new Float32Array(buffer)
    source = 'IGN LiDAR HD'
  } else if (product?.id === 'USGS 3DEP') {
    const params = new URLSearchParams({
      bbox: bounds.join(','),
      size: [width, height].join(','),
      bboxSR: 4326,
      imageSR: 4326,
      pixelType: 'F32',
      format: 'tiff',
      f: 'image',
      compression: 'none',
      adjustAspectRatio: false,
      renderingRule: JSON.stringify({ rasterFunction: 'None' }),
    })
    const root = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/'
    data = usgsPixels(
      await (await download(root + 'exportImage?' + params, signal, product)).arrayBuffer(),
      width,
      height,
    )
    source = 'USGS 3DEP'
  } else return null
  if (
    data.length !== width * height ||
    !data.some((x) => x !== 0) ||
    data.some((x) => !(x > -500 && x < 9000))
  )
    throw new Error('Incomplete elevation coverage')
  return { bounds, ...size, data, source }
}

export function imageSources(bounds, access = permitted, plan = resolveProviders(bounds)) {
  return plan.imagery
    .filter((p) => ['lookup', 'cache', 'derive'].every((op) => access(p.id, op)))
    .map((product) => ({
      usage: product,
      id: product.id,
      layer: product.id === sentinel ? 's2cloudless-2017' : 'ORTHOIMAGERY.ORTHOPHOTOS',
      capture: product.id === sentinel ? '2017' : null,
      native: product.native,
      pitch: product.pitch,
      max: product.id === sentinel ? 1536 : 2048,
    }))
}

export async function imagery(bounds, signal, read = raster, plan) {
  for (const product of imageSources(bounds, permitted, plan)) {
    signal?.throwIfAborted()
    const size = dimensions(bounds, product.pitch, product.max)
    const url =
      product.id !== sentinel
        ? ign(bounds, size, product.layer, 'image/jpeg')
        : 'https://tiles.maps.eox.at/wms?' +
          new URLSearchParams({
            SERVICE: 'WMS',
            VERSION: '1.1.1',
            REQUEST: 'GetMap',
            LAYERS: product.layer,
            STYLES: '',
            SRS: 'EPSG:4326',
            BBOX: bounds.join(','),
            WIDTH: size.width,
            HEIGHT: size.height,
            FORMAT: 'image/jpeg',
          })
    const result = await read(url, bounds, product.id, signal, undefined, product.usage).catch(() => null)
    signal?.throwIfAborted()
    if (result?.canvas?.width === size.width && result.canvas.height === size.height)
      return { ...result, profile: { ...result.profile, capture: product.capture, native: product.native } }
    product.usage.failure ??= 'unusable image'
  }
  return null
}

// Raw RGB encodes heights down to 1/256 m. Colour management and
// photographic brightness checks can both corrupt valid, flat terrain.
async function tilePixels(blob) {
  const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
  try {
    if (image.width !== 256 || image.height !== 256) throw Error('Invalid terrain tile')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, 256, 256).data
  } finally {
    image.close()
  }
}

// Terrarium tiles use Web Mercator. Convert back to a regular lon/lat grid
// before sampling, so heights and the imagery stay aligned at high latitude.
export async function terrarium(
  area,
  signal,
  product = resolveProviders(area).terrain.find((p) => p.id === mapzen),
  decode = tilePixels,
) {
  if (!product) return null
  signal?.throwIfAborted()
  const [w, s, e, n] = area
  const merc = (lat) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2
  const latitude = (y) => (Math.atan(Math.sinh((1 - y * 2) * Math.PI)) * 180) / Math.PI
  let zoom = 12
  while (Math.max((e - w) / 360, merc(s) - merc(n)) * 2 ** zoom > 2) zoom--
  const count = 2 ** zoom
  const left = Math.floor(((w + 180) * count) / 360)
  const right = Math.ceil(((e + 180) * count) / 360)
  const top = Math.floor(merc(n) * count)
  const bottom = Math.ceil(merc(s) * count)
  const width = (right - left) * 256,
    height = (bottom - top) * 256
  const north = latitude(top / count),
    south = latitude(bottom / count)
  const bounds = [(left * 360) / count - 180, south, (right * 360) / count - 180, north]
  // Fetch up to 3 × 3 PNGs concurrently under one provider budget. Decode
  // one at a time into a continuous window, retaining the provider's mask.
  const requests = []
  for (let y = top; y < bottom; y++)
    for (let x = left; x < right; x++) {
      const url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + [zoom, x, y].join('/') + '.png'
      requests.push(download(url, signal, product))
    }
  const tiles = await Promise.all(requests)
  const span = (2 * Math.PI * 6378137) / count,
    pitch = span / 256
  const band = {
    source: mapzen,
    layer: 'terrarium',
    kind: 'ground',
    frame: 'EPSG:3857',
    datum: 'Mapzen Terrain Tiles (unknown)',
    units: 'm',
    pixel: 'corner',
    affine: [pitch, 0, (left - count / 2) * span, 0, -pitch, (count / 2 - top) * span],
    width,
    height,
  }
  const reader = terrariumReader(band, {
    encoding: 'terrarium',
    stride: 4,
    tileSize: 256,
    async read(window) {
      const i = (window.y / 256) * (right - left) + window.x / 256
      return { ...window, datum: band.datum, bytes: await decode(tiles[i]) }
    },
  })
  const { data, valid } = await reader.readWindow({ x: 0, y: 0, width, height, signal })
  if (valid.includes(0) || data.some((m) => !(m >= -12000 && m <= 9000)))
    throw Error('Incomplete terrain tile')
  const regular = new Float32Array(width * height)
  for (let j = 0; j < height; j++) {
    const v = merc(north + ((south - north) * (j + 0.5)) / height)
    const y = Math.max(0, Math.min(height - 1, (v * count - top) * 256 - 0.5))
    const a = Math.min(height - 2, Math.floor(y))
    for (let i = 0; i < width; i++) {
      const k = a * width + i
      regular[j * width + i] = data[k] + (data[k + width] - data[k]) * (y - a)
    }
  }
  const resolution = Math.round(((north - south) * 111132) / height)
  return { bounds, width, height, data: regular, resolution, source: mapzen }
}

export function simulated(bounds) {
  const { width, height, resolution } = dimensions(bounds, 12, 320)
  const data = new Float32Array(width * height)
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const x = (i * resolution) / 350 + bounds[0]
      const y = (j * resolution) / 350 + bounds[1]
      data[j * width + i] = 300 + 24 * Math.sin(x) * Math.cos(y) + 10 * Math.cos(1.4 * x - y)
    }
  }
  return { bounds, width, height, data, source: 'Simulated', resolution: null, fictional: true }
}
