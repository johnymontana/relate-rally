import pikes from './pikes.json' with { type: 'json' }
import { decodeTerrain } from './terrain.js'

export const route = pikes.route

// The summit is above 4,300 m. Decimetres fit the whole mountain into uint16.
export function decodePikes(blob) {
  return decodeTerrain(
    blob,
    {
      bounds: pikes.bounds,
      source: 'USGS 3DEP',
      resolution: 1,
      backgroundResolution: 10,
    },
    10,
  )
}

async function load() {
  const path = '/pikes/terrain.dem'
  if (typeof process !== 'undefined' && process.versions?.node) {
    const fs = process.getBuiltinModule('node:fs/promises')
    return decodePikes(new Blob([await fs.readFile(new URL('../../public' + path, import.meta.url))]))
  }
  const response = await fetch(globalThis.rallyFiles?.[path] ?? path)
  if (!response.ok) throw new Error('Pikes Peak elevation unavailable')
  return decodePikes(await response.blob())
}

let local
export function pikesTerrain() {
  return (local ??= load().catch((error) => {
    local = null
    throw error
  }))
}
