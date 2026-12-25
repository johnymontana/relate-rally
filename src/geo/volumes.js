// Worker only. Replace this small pack adapter when spatially-relate #49
// exposes polygon partitions. The game chooses the vertical precedence.
import clip from 'polygon-clipping'
import { rings, validRing } from './buildings.js'

export function partitionBuilding(parent) {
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
  parts.sort((a, b) => b.height - a.height || (a.id < b.id ? -1 : 1))
  let remaining = [rings(parent)]
  const faces = []
  function emit(polygons, part) {
    for (const polygon of polygons) {
      const [ring, ...holes] = polygon.map((r) => r.slice(0, -1))
      faces.push({
        ring,
        holes,
        ...(part && { part: part.id, height: part.height, minHeight: part.minHeight ?? 0 }),
      })
    }
  }
  for (const part of parts) {
    if (!remaining.length) break
    const covered = clip.intersection(remaining, rings(part))
    if (!covered.length) continue
    emit(covered, part)
    remaining = clip.difference(remaining, covered)
  }
  if (!faces.length) return
  emit(remaining)
  return faces
}
