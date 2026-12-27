import { localPolygon } from './encounters.js'
import { rings, validRing } from './buildings.js'

// The partition API emits closed MULTIPOLYGON WKT in east/north metres.
// The renderer stores open geographic rings, one face per connected piece.
function polygons(geom, geo) {
  const match = /^MULTIPOLYGON\s*\(\(\((.*)\)\)\)$/.exec(geom)
  if (!match) throw Error('Invalid partition geometry')
  return match[1].split(/\)\)\s*,\s*\(\(/).map((polygon) =>
    polygon.split(/\)\s*,\s*\(/).map((ring) => {
      const points = ring.split(',').map((pair) => {
        const [x, y] = pair.trim().split(/\s+/).map(Number)
        return [geo.lon + x / geo.sx, geo.lat + y / geo.sz]
      })
      points.pop()
      if (!validRing(points)) throw Error('Invalid partition ring')
      return points
    }),
  )
}

export function partitionBuilding(local, geo, parent) {
  const parts = (parent.parts ?? []).filter(
    (p) =>
      p.confirmed &&
      !p.conflict &&
      !p.ambiguous &&
      p.parent === parent.id &&
      typeof p.id === 'string' &&
      p.id.trim() &&
      rings(p).every(validRing) &&
      (p.unit ?? 'm') === 'm' &&
      Number.isFinite(p.height) &&
      p.height >= 2 &&
      p.height <= 60 &&
      Number.isFinite(p.minHeight ?? 0) &&
      (p.minHeight ?? 0) >= 0 &&
      (p.minHeight ?? 0) < p.height,
  )
  if (!parts.length || parts.length > 64 || new Set(parts.map((p) => p.id)).size !== parts.length) return
  const feature = (b) => ({ id: b.id, frame: 'rally', geom: localPolygon(geo, b) })
  // Integer rank preserves arbitrary fractional heights and stable ID ties.
  parts.sort((a, b) => b.height - a.height || (a.id < b.id ? -1 : 1))
  const { faces } = local.partition({
    parent: feature(parent),
    parts: parts.map((p, i) => ({ ...feature(p), priority: parts.length - i })),
  })
  if (!faces.some((f) => f.owner !== parent.id)) return
  return faces.flatMap(({ owner, geom }) => {
    const part = parts.find((p) => p.id === owner)
    return polygons(geom, geo).map(([ring, ...holes]) => ({
      ring,
      holes,
      ...(part && { part: part.id, height: part.height, minHeight: part.minHeight ?? 0 }),
    }))
  })
}
