import { inside } from './roads.js'

export const rings = (b) => [b.ring, ...(b.holes ?? [])]
export const placesIn = (b) => b.places ?? (b.place ? [b.place] : [])
export const validRing = (r) =>
  Array.isArray(r) &&
  r.length >= 3 &&
  r.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))

// The small reviewed summit window has a fixed metric scale. Include inner
// walls in proximity tests, but leave the courtyard itself unoccupied.
function nearWall([lon, lat], ring, margin) {
  return ring.some(([x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length]
    const dx = (u - x) * 80100,
      dy = (v - y) * 111132
    const px = (lon - x) * 80100,
      py = (lat - y) * 111132
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)))
    return (px - t * dx) ** 2 + (py - t * dy) ** 2 <= margin * margin
  })
}
function contains(b, point) {
  return inside(point, b.ring) && !b.holes?.some((r) => inside(point, r))
}
export function occupied(buildings, lon, lat, margin = 0) {
  const p = [lon, lat]
  return (buildings ?? []).some(
    (b) => contains(b, p) || (margin > 0 && rings(b).some((r) => nearWall(p, r, margin))),
  )
}

// A point on a wall, in a courtyard or covered by competing outlines
// cannot establish the parent. Apply this even on worker fallback.
function ownership(buildings, owner, p) {
  if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) return 'unknown'
  if (buildings.some((b) => rings(b).some((r) => nearWall(p, r, 0.05)))) return 'boundary'
  if (!contains(owner, p)) return 'outside'
  return buildings.some((b) => b !== owner && contains(b, p)) ? 'ambiguous' : 'inside'
}

const validHeight = (h) => Number.isFinite(h) && h >= 2 && h <= 60

// Only a registered pair of surfaces can supply a height difference.
// Cells must be inside an eroded roof mask and clear of canopy and voids.
export function heightOf(b) {
  if (validHeight(b.height) && !b.ambiguous && !b.conflict && (b.unit ?? 'm') === 'm')
    return { height: b.height }
  const pair = b.roofGrid
  if (
    pair?.unit === 'm' &&
    pair.datum &&
    pair.datum === pair.groundDatum &&
    pair.aligned &&
    Array.isArray(pair.cells)
  ) {
    const values = pair.cells
      .filter(
        (c) =>
          c.roof === true &&
          c.vegetation === false &&
          !c.void &&
          Number.isFinite(c.top) &&
          Number.isFinite(c.ground),
      )
      .map((c) => c.top - c.ground)
      .filter(validHeight)
      .sort((a, b) => a - b)
    if (values.length >= 5 && values.length >= pair.cells.length / 2) {
      const i = Math.floor(values.length / 2)
      return {
        height: (values[i] + values[values.length - 1 - i]) / 2,
        estimate: 'Masked median roof minus ground',
        heightSource: 'canopy',
      }
    }
  }
  const floors = Number.isInteger(b.floors) && b.floors > 0 && b.floors <= 12
  return {
    height: floors ? b.floors * 3.25 : 6.5,
    estimate: floors ? 'Floor count × 3.25 m' : 'Regional two-storey estimate',
    heightSource: floors ? 'topo' : 'game',
  }
}

export function prepareBuildings(input) {
  const buildings = input.filter((b) => rings(b).every(validRing))
  const ids = new Set(),
    duplicate = new Set()
  for (const b of buildings)
    for (const p of placesIn(b)) {
      if (ids.has(p.id)) duplicate.add(p.id)
      ids.add(p.id)
    }
  return buildings.map((b) => {
    const out = { id: b.id, ring: b.ring, ...(b.holes && { holes: b.holes }), ...heightOf(b) }
    const places = [],
      excluded = []
    for (const { id, name, category, point } of placesIn(b)) {
      if (![id, name, category].every((v) => typeof v === 'string' && v.trim())) continue
      const reason = duplicate.has(id) ? 'ambiguous' : ownership(buildings, b, point)
      if (reason === 'inside') places.push({ id, name, category, point })
      else excluded.push({ id, reason })
    }
    if (excluded.length) out.excluded = excluded
    if (b.places) out.places = places
    else if (places.length) out.place = places[0]
    return out
  })
}
