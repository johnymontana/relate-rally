import snapshot from './turini-pack.json' with { type: 'json' }
import { packLayers } from './releases.js'

const validBounds = (b) =>
  Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] < b[2] && b[1] < b[3]
const contains = ([w, s, e, n], [x, y, u, v]) => x >= w && y >= s && u <= e && v <= n
const intersects = ([w, s, e, n], [x, y, u, v]) => u >= w && x <= e && v >= s && y <= n
export const pinned = snapshot

// Required layers advance together. Optional layers can fail independently.
export function selectPack(bounds, candidates = [pinned]) {
  for (const pack of candidates) {
    if (
      pack?.schema !== 1 ||
      pack.crs !== 'OGC:CRS84' ||
      !Array.isArray(pack.layers) ||
      !validBounds(pack.bounds) ||
      !contains(pack.bounds, bounds)
    )
      continue
    const { included } = packLayers(pack.layers.filter((l) => l && typeof l.id === 'string'))
    const layers = included.filter(
      (l) =>
        l.schema === 1 &&
        l.decoded > 0 &&
        l.decoded <= 32 * 1024 * 1024 &&
        /^[a-f0-9]{64}$/.test(l.sha256) &&
        validBounds(l.bounds) &&
        intersects(l.bounds, bounds),
    )
    if (!['network', 'terrain'].every((id) => layers.some((l) => l.id === id && contains(l.bounds, bounds))))
      continue
    const coverage = {}
    for (const id of ['image', 'summit']) {
      const layer = layers.find((l) => l.id === id)
      coverage[id] = !layer ? 'unavailable' : contains(layer.bounds, bounds) ? 'full' : 'partial'
    }
    return { version: pack.version, layers, coverage }
  }
  return null
}

export async function checkedBlob(id, blob, pack = pinned) {
  const layer = pack.layers.find((l) => l.id === id)
  if (!layer || layer.schema !== 1) throw new Error('Unsupported layer ' + id)
  const decoded = layer.decodedHash && blob.size === layer.decoded
  if (!decoded && blob.size !== layer.bytes) throw new Error('Unexpected size of ' + id)
  // A plain HTTP LAN server can lack SubtleCrypto. Keep the size check and
  // the build-time pin on those origins so the offline game remains playable.
  if (globalThis.crypto?.subtle) {
    const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
    const hex = Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')
    if (hex !== (decoded ? layer.decodedHash : layer.sha256)) throw new Error('Damaged pack layer ' + id)
  }
  return blob
}
