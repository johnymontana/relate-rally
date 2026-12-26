import { permitted } from './releases.js'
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

async function fetchBytes(url, signal) {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error('Elevation service unavailable')
  return res.arrayBuffer()
}

function inRegion([w, s, e, n], [west, south, east, north]) {
  return w >= west && s >= south && e <= east && n <= north
}

const france = [-5.3, 41.2, 9.7, 51.3]
const usa = [-125, 24, -66, 50]

function ign(bounds, size, layer, format) {
  return 'https://data.geopf.fr/wms-r/wms?' + new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: layer,
    STYLES: 'normal', CRS: 'CRS:84', BBOX: bounds.join(','),
    WIDTH: size.width, HEIGHT: size.height, FORMAT: format,
  })
}

// Read the exact USGS exportImage format requested below. Any other TIFF
// layout should be delegated to a full TIFF decoder or the global DEM.
export function usgsPixels(buffer, width, height) {
  const view = new DataView(buffer)
  const short = pos => view.getUint16(pos, true)
  const long = pos => view.getUint32(pos, true)
  if (short(0) !== 0x4949 || short(2) !== 42) throw new Error('Expected a little-endian TIFF')
  const ifd = long(4), tags = {}
  for (let i = 0; i < short(ifd); i++) {
    const p = ifd + 2 + i * 12
    tags[short(p)] = short(p + 2) === 3 ? short(p + 8) : long(p + 8)
  }
  const tw = tags[322], th = tags[323], offsets = tags[324]
  if (tags[256] !== width || tags[257] !== height || tags[258] !== 32 ||
    tags[259] !== 1 || tags[277] !== 1 || tags[339] !== 3 || !tw || !th || !offsets) {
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

export async function highResolution(bounds, signal) {
  const size = dimensions(bounds, 1, 1536)
  const { width, height } = size
  let data, source
  if (inRegion(bounds, france) && eligible('IGN LiDAR HD')) {
    const layer = 'IGNF_LIDAR-HD_MNT_ELEVATION.ELEVATIONGRIDCOVERAGE.WGS84G'
    const buffer = await fetchBytes(ign(bounds, size, layer, 'image/x-bil;bits=32'), signal)
    data = new Float32Array(buffer)
    source = 'IGN LiDAR HD'
  } else if (inRegion(bounds, usa) && eligible('USGS 3DEP')) {
    const params = new URLSearchParams({
      bbox: bounds.join(','), size: [width, height].join(','), bboxSR: 4326, imageSR: 4326,
      pixelType: 'F32', format: 'tiff', f: 'image', compression: 'none', adjustAspectRatio: false,
      renderingRule: JSON.stringify({ rasterFunction: 'None' }),
    })
    const root = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/'
    data = usgsPixels(await fetchBytes(root + 'exportImage?' + params, signal), width, height)
    source = 'USGS 3DEP'
  } else return null
  if (data.length !== width * height || !data.some(x => x !== 0) ||
    data.some(x => !(x > -500 && x < 9000))) throw new Error('Incomplete elevation coverage')
  return { bounds, ...size, data, source }
}

const sentinel = 'EOxCloudless · Sentinel-2 (2017)'
function eligible(id, access = permitted) {
  return ['lookup', 'cache', 'derive'].every((op) => access(id, op))
}

// Do not promote a coarser or unreviewed product because the requested
// output dimensions happen to be small. The year is part of the license.
export function imageSources(bounds, access = permitted) {
  const candidates = []
  if (inRegion(bounds, france) && eligible('IGN BD ORTHO', access))
    candidates.push({
      id: 'IGN BD ORTHO',
      layer: 'ORTHOIMAGERY.ORTHOPHOTOS',
      capture: null,
      native: null,
      pitch: 1,
      max: 2048,
    })
  if (eligible(sentinel, access))
    candidates.push({
      id: sentinel,
      layer: 's2cloudless-2017',
      capture: '2017',
      native: 10,
      pitch: 10,
      max: 1536,
    })
  return candidates
}

export async function imagery(bounds, signal, read = raster) {
  for (const product of imageSources(bounds)) {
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
    const result = await read(url, bounds, product.id, signal).catch(() => null)
    signal?.throwIfAborted()
    if (result?.canvas?.width === size.width && result.canvas.height === size.height)
      return { ...result, profile: { ...result.profile, capture: product.capture, native: product.native } }
  }
  return null
}

// Terrarium tiles use Web Mercator. Convert back to a regular lon/lat grid
// before sampling, so heights and the imagery stay aligned at high latitude.
export async function terrarium([w, s, e, n], signal) {
  const merc = lat => (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2
  const latitude = y => Math.atan(Math.sinh((1 - y * 2) * Math.PI)) * 180 / Math.PI
  let zoom = 12
  while (Math.max((e - w) / 360, merc(s) - merc(n)) * 2 ** zoom > 2) zoom--
  const count = 2 ** zoom
  const left = Math.floor((w + 180) * count / 360)
  const right = Math.ceil((e + 180) * count / 360)
  const top = Math.floor(merc(n) * count)
  const bottom = Math.ceil(merc(s) * count)
  const width = (right - left) * 256, height = (bottom - top) * 256
  const north = latitude(top / count), south = latitude(bottom / count)
  const bounds = [left * 360 / count - 180, south, right * 360 / count - 180, north]
  const data = new Float32Array(width * height)
  const tiles = []
  async function load(x, y) {
    const url = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + [zoom, x, y].join('/') + '.png'
    const { canvas } = await raster(url, null, null, signal)
    if (canvas.width !== 256 || canvas.height !== 256) throw new Error('Invalid terrain tile')
    const pixels = canvas.getContext('2d').getImageData(0, 0, 256, 256).data
    for (let row = 0; row < 256; row++) {
      const i = ((y - top) * 256 + row) * width + (x - left) * 256
      for (let col = 0; col < 256; col++) {
        const k = (row * 256 + col) * 4
        data[i + col] = pixels[k] * 256 + pixels[k + 1] + pixels[k + 2] / 256 - 32768
      }
    }
  }
  for (let x = left; x < right; x++) {
    for (let y = top; y < bottom; y++) tiles.push(load(x, y))
  }
  await Promise.all(tiles)
  const regular = new Float32Array(width * height)
  for (let j = 0; j < height; j++) {
    const v = merc(north + (south - north) * (j + 0.5) / height)
    const y = Math.max(0, Math.min(height - 1, (v * count - top) * 256 - 0.5))
    const a = Math.min(height - 2, Math.floor(y))
    for (let i = 0; i < width; i++) {
      const k = a * width + i
      regular[j * width + i] = data[k] + (data[k + width] - data[k]) * (y - a)
    }
  }
  const resolution = Math.round((north - south) * 111132 / height)
  return { bounds, width, height, data: regular, resolution, source: 'Mapzen Terrain Tiles' }
}

export function simulated(bounds) {
  const { width, height, resolution } = dimensions(bounds, 12, 320)
  const data = new Float32Array(width * height)
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const x = i * resolution / 350 + bounds[0]
      const y = j * resolution / 350 + bounds[1]
      data[j * width + i] = 300 + 24 * Math.sin(x) * Math.cos(y) + 10 * Math.cos(1.4 * x - y)
    }
  }
  return { bounds, width, height, data, source: 'Simulated', resolution: null, fictional: true }
}
