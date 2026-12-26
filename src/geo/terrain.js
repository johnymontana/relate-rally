import { turiniBounds } from './presets.js'

const clamp = (x, upper) => Math.max(0, Math.min(x, upper))
function bilinear(data, width, height, u, v) {
  // Coordinates refer to *cell centres*, as in GDAL pixel-is-area products.
  const x = clamp(u * width - 0.5, width - 1)
  const y = clamp(v * height - 0.5, height - 1)
  const i = Math.min(Math.floor(x), width - 2)
  const j = Math.min(Math.floor(y), height - 2)
  const k = i + j * width
  const a = data[k] + (data[k + 1] - data[k]) * (x - i)
  const b = data[k + width] + (data[k + width + 1] - data[k + width]) * (x - i)
  return a + (b - a) * (y - j)
}

function fineSample(t, i, j, fallback) {
  const b = t.size
  const offset = t.table[Math.floor(j / b) * (t.width / b) + Math.floor(i / b)]
  return offset >= 0 ? t.data[offset + (j % b) * b + i % b] / (t.unitsPerMeter ?? 20) : fallback
}

export function sampleHeight(terrain, lon, lat) {
  const { bounds, width, height, data, tiles } = terrain
  const u = (lon - bounds[0]) / (bounds[2] - bounds[0])
  const v = (bounds[3] - lat) / (bounds[3] - bounds[1])
  const low = bilinear(data, width, height, u, v)
  if (!tiles) return low
  const x = clamp(u * tiles.width - 0.5, tiles.width - 1)
  const y = clamp(v * tiles.height - 0.5, tiles.height - 1)
  const i = Math.min(Math.floor(x), tiles.width - 2)
  const j = Math.min(Math.floor(y), tiles.height - 2)
  const a = fineSample(tiles, i, j, low)
  const b = fineSample(tiles, i + 1, j, low)
  const c = fineSample(tiles, i, j + 1, low)
  const d = fineSample(tiles, i + 1, j + 1, low)
  return (a + (b - a) * (x - i)) * (1 - y + j) + (c + (d - c) * (x - i)) * (y - j)
}

// Undo horizontal and vertical differencing, independently for each tile.
function unpack(array, width, height) {
  const size = width * height
  for (let i = 0; i < array.length; i++) {
    if (i % width) array[i] += array[i - 1]
  }
  for (let i = 0; i < array.length; i++) {
    if (i % size >= width) array[i] += array[i - width]
  }
  return array
}

export function decodeTurini(blob) {
  return decodeTerrain(blob, {
    bounds: turiniBounds, source: 'IGN LiDAR HD', resolution: 1, backgroundResolution: 10,
  })
}

export async function decodeTerrain(blob, metadata, unitsPerMeter = 20) {
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'))
  const buffer = await new Response(stream).arrayBuffer()
  const [w, h, size] = new Uint16Array(buffer, 0, 3)
  const width = w / 10, height = h / 10
  const present = new Uint8Array(buffer, 6, w * h / size ** 2)
  const table = new Int32Array(present.length)
  let offset = 0
  for (let i = 0; i < table.length; i++) {
    table[i] = present[i] ? offset : -1
    if (present[i]) offset += size ** 2
  }
  const low = new Uint16Array(buffer, present.length + 6, width * height)
  const high = new Uint16Array(buffer, low.byteOffset + low.byteLength, offset)
  return {
    ...metadata, width, height,
    data: Float32Array.from(unpack(low, width, height), n => n / unitsPerMeter),
    tiles: { width: w, height: h, size, table, data: unpack(high, size, size), unitsPerMeter },
  }
}
