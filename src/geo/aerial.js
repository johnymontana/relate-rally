import { registered, imageQuality, controls } from './registration.js'
import aerial from './aerial-index.json' with { type: 'json' }
import { permitted, registry } from './releases.js'
import { pinned } from './region.js'

const MiB = 1024 ** 2
const path = '/geo/m70-ortho.bin'
export const bundled = !!globalThis.rallyFiles
const approved = () => ['cache', 'derive', 'redistribute'].every((use) => permitted('summitOrtho', use))
const failure = 'Roadside imagery unavailable. The standard view is still playable.'

// Keep only completed, verified public data. The cache survives worker exit
// and never shares a key or storage budget with a saved course.
export function rangeStore(capacity = MiB) {
  const entries = new Map()
  let size = 0
  return {
    get(key) {
      const hit = entries.get(key)
      if (hit) {
        entries.delete(key)
        entries.set(key, hit)
      }
      return hit
    },
    put(key, blob) {
      if (blob.size > capacity || entries.has(key)) return
      while (size + blob.size > capacity) {
        const first = entries.keys().next().value
        size -= entries.get(first).size
        entries.delete(first)
      }
      entries.set(key, blob)
      size += blob.size
    },
    get size() {
      return size
    },
  }
}

const session = rangeStore()

export function planAerial(ids, cache = session, index = aerial) {
  if (!ids?.length || !approved()) return null
  const {
    cols,
    rows,
    tile,
    bounds: [w, s, e, n],
  } = index
  const tiles = [...new Set(ids)]
    .sort((a, b) => a - b)
    .map((id) => {
      if (!Number.isInteger(id) || id < 0 || id >= index.tiles.length) throw Error(failure)
      const row = index.tiles[id]
      const key = [index.sha256, row.offset, row.size, row.digest].join(':')
      return { ...row, id, key, x: id % cols, y: Math.floor(id / cols), hit: cache.get(key) }
    })
  const left = Math.min(...tiles.map((t) => t.x)),
    right = 1 + Math.max(...tiles.map((t) => t.x))
  const top = Math.min(...tiles.map((t) => t.y)),
    bottom = 1 + Math.max(...tiles.map((t) => t.y))
  const width = (right - left) * tile,
    height = (bottom - top) * tile
  const bounds = [
    w + ((e - w) * left) / cols,
    n - ((n - s) * bottom) / rows,
    w + ((e - w) * right) / cols,
    n - ((n - s) * top) / rows,
  ]
  const ranges = []
  let transfer = 0,
    hits = 0
  for (const t of tiles) {
    if (t.hit) {
      hits++
      continue
    }
    transfer += t.size
    let current = ranges.at(-1)
    if (!current || current.end !== t.offset || current.tiles.length >= 4) {
      current = { start: t.offset, end: t.offset, tiles: [] }
      ranges.push(current)
    }
    current.end += t.size
    current.tiles.push(t)
  }
  return {
    tiles,
    ranges,
    transfer,
    hits,
    left,
    top,
    width,
    height,
    bounds,
    index,
    cache,
    decoded: (width * height + tile * tile) * 4,
    texture: Math.ceil((width * height * 4 * 4) / 3),
  }
}

let retryAt = 0
async function readRange(response, range, index, signal) {
  const { start, end } = range
  const expected = 'bytes ' + start + '-' + (end - 1) + '/' + index.bytes
  const length = response.headers.get('content-length')
  if (
    response.status !== 206 ||
    response.headers.get('content-range') !== expected ||
    (length != null && Number(length) !== end - start) ||
    !response.body
  ) {
    await response.body?.cancel()
    if (response.status === 429) {
      const retry = response.headers.get('retry-after')
      const ms =
        retry && !Number.isFinite(Number(retry)) ? Date.parse(retry) - Date.now() : Number(retry) * 1000
      retryAt = Date.now() + Math.max(10000, ms || 0)
      throw Error('Tile service busy. Try again later.')
    }
    throw Error(failure)
  }
  const reader = response.body.getReader()
  const bytes = new Uint8Array(end - start)
  let used = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      if (used + value.length > bytes.length) throw Error(failure)
      bytes.set(value, used)
      used += value.length
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  if (used !== bytes.length) throw Error(failure)
  return bytes
}

// The reviewed release and each exact range have independent content
// validators. Do not rely on ETags being exposed or stable across CDNs.
export async function readTiles(plan, { limit, signal, progress = () => {}, request = fetch }) {
  if (!plan || !approved() || !globalThis.crypto?.subtle) throw Error(failure)
  if (
    !Number.isFinite(limit) ||
    plan.transfer > Math.min(limit, MiB) ||
    plan.decoded > 16 * MiB ||
    plan.texture > 21 * MiB
  )
    throw Error('Detail exceeds the budget. No tiles requested.')
  if (plan.ranges.length && Date.now() < retryAt) throw Error('Tile service busy. Try again later.')
  const data = new Map(plan.tiles.filter((t) => t.hit).map((t) => [t.id, t.hit]))
  let completed = 0
  for (const range of plan.ranges) {
    signal.throwIfAborted()
    const response = await request(path, {
      signal,
      headers: { Range: 'bytes=' + range.start + '-' + (range.end - 1) },
    })
    const bytes = await readRange(response, range, plan.index, signal)
    const cacheable =
      !response.redirected && !/private|no-cache|no-store/i.test(response.headers.get('cache-control') ?? '')
    for (const tile of range.tiles) {
      const pos = tile.offset - range.start
      const part = bytes.subarray(pos, pos + tile.size)
      const digest = await crypto.subtle.digest('SHA-256', part)
      signal.throwIfAborted()
      if (Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('') !== tile.digest)
        throw Error('Aerial release changed or damaged. Reload to check for an update.')
      const blob = new Blob([part], { type: 'image/jpeg' })
      if (cacheable) plan.cache.put(tile.key, blob)
      data.set(tile.id, blob)
    }
    completed += bytes.length
    progress(completed, plan.transfer)
  }
  signal.throwIfAborted()
  return data
}

export async function loadAerial(plan, options) {
  const {
    width,
    height,
    bounds,
    left,
    top,
    index: { tile, sha256 },
  } = plan
  const data = await readTiles(plan, options)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  for (const { x, y, id } of plan.tiles) {
    options.signal.throwIfAborted()
    const image = await createImageBitmap(data.get(id))
    try {
      if (image.width !== tile || image.height !== tile) throw Error(failure)
      if (imageQuality(image) !== 'usable') throw Error(failure)
      ctx.drawImage(image, (x - left) * tile, (y - top) * tile)
    } finally {
      image.close()
    }
  }
  options.signal.throwIfAborted()
  const detail = { canvas, bounds, release: sha256, ids: plan.tiles.map((t) => t.id) }
  if (!registered(detail)) throw Error('Unverified image registration. Keeping the standard view.')
  return detail
}

export function withAerial(course, detail) {
  const ledger = course.facts.ledger
  const records = ledger.records.filter((r) => r.asset !== 'aerial')
  if (detail) {
    const source = registry.summitOrtho
    records.push({
      ...source,
      id: 'summitOrtho',
      asset: 'aerial',
      field: 'Roadside image',
      digest: detail.release,
      method:
        detail.ids.length +
        ' corridor tiles · pack ' +
        detail.release.slice(0, 12) +
        ' · six summit controls · max offset ' +
        Math.max(...controls().map((c) => c.metres)).toFixed(2) +
        ' m',
      confidence: 'mapped',
    })
  }
  return { ...course, aerial: detail, facts: { ...course.facts, ledger: { ...ledger, records } } }
}

export function availablePlan(course) {
  if (course.pack?.version !== pinned.version || !course.imagery) return null
  const ids = course.pilot?.aerialTiles
  if (!Array.isArray(ids) || ids.some((id) => !Number.isInteger(id) || !aerial.tiles[id])) return null
  return planAerial(ids)
}
