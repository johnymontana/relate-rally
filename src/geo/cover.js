import { exclusionIndex } from '@johnymontana/spatially-relate/local'
import { occupied, rings } from './buildings.js'
import { inside } from './roads.js'

// Paved forecourt digitized from IGN BD ORTHO, including the parking
// strip and northern fork. This is scenery, never a routable junction.
export const forecourt = [
  [7.39111, 43.97798],
  [7.39151, 43.97772],
  [7.39144, 43.97831],
  [7.39199, 43.97831],
  [7.3917, 43.97776],
  [7.39186, 43.97762],
  [7.3918, 43.97751],
  [7.39194, 43.97701],
  [7.39179, 43.97686],
  [7.39163, 43.97691],
  [7.39153, 43.97748],
  [7.39133, 43.97756],
  [7.3908, 43.97763],
  [7.39091, 43.97782],
]

export function groundZones(pack) {
  return [
    ...(pack?.bounds ? [{ id: 'ign/turini/forecourt', kind: 'parking', ring: forecourt }] : []),
    ...(pack?.coverZones ?? []),
  ]
}

export function gridHeight(pack, lon, lat) {
  if (!pack.heights?.length) return null
  const [w, s, e, n] = pack.bounds
  const col = Math.floor(((lon - w) / (e - w)) * pack.heights[0].length)
  const row = Math.floor(((n - lat) / (n - s)) * pack.heights.length)
  const digit = pack.heights[row]?.[col]
  return digit && /^[0-9a-z]$/i.test(digit) ? parseInt(digit, 36) : null
}

// Only reviewed, positive evidence can turn a missing grid cell into a
// known opening or forest. Trees without those controls are decorative.
function zoneAt(pack, x, y) {
  if (inside([x, y], forecourt)) return 'parking'
  let forest = false
  for (const zone of pack.coverZones ?? []) {
    if (!occupied([zone], x, y)) continue
    if (zone.kind !== 'forest') return zone.kind
    forest = true
  }
  return forest ? 'forest' : null
}

const directRoof = (buildings) => (x, y, margin) => occupied(buildings, x, y, margin)

// Build once for both passes over the summit probes. Use the fixed
// metres per degree of nearWall in buildings.js, including courtyard walls.
export function roofMask({ buildings }, geo) {
  const exact = directRoof(buildings)
  if (!buildings?.length) return exact
  const frame = 'M70'
  const xy = (x, y) => [(x - geo.lon) * 80100, (y - geo.lat) * 111132]
  let index
  try {
    const roofs = buildings.map((b) => ({
      frame,
      id: b.id,
      kind: 'roof',
      source: 'M70',
      priority: 0,
      geometry: {
        type: 'Polygon',
        coordinates: rings(b).map((r) => [...r, r[0]].map(([x, y]) => xy(x, y))),
      },
    }))
    index = exclusionIndex(roofs, { frame, tileSizeM: 12 })
  } catch {
    return exact
  }
  return (x, y, margin = 0) => {
    if (index) {
      // Allow a micrometre for projection roundoff in the filter only.
      const probe = { frame, start: xy(x, y), radiusM: margin + 1e-6 }
      try {
        if (!index.query([probe]).blocked[0]) return false
      } catch {
        index = null // Continue with the original check if a query exceeds its budget.
      }
    }
    return exact(x, y, margin)
  }
}

export function coverSample(pack, x, y, margin = 0, roof = directRoof(pack.buildings)) {
  const zone = zoneAt(pack, x, y)
  if (roof(x, y, margin)) return { kind: 'roof' }
  if (zone && zone !== 'forest') return { kind: zone }
  const h = gridHeight(pack, x, y)
  if (zone === 'forest') return { kind: 'forest', h: h >= 5 ? h : null, mapped: true }
  if (h === null) return { kind: 'unknown' }
  if (h < 5) return { kind: 'open' }
  // An isolated tall return could be a pole. Look for adjacent elevated
  // cells before classifying an unlabelled stand. This remains an estimate.
  const [w, s, e, n] = pack.bounds
  const dx = (e - w) / pack.heights[0].length,
    dy = (n - s) / pack.heights.length
  for (const [u, v] of [
    [x + dx, y],
    [x - dx, y],
    [x, y + dy],
    [x, y - dy],
  ]) {
    if (gridHeight(pack, u, v) >= 5 && !roof(u, v, 1) && !zoneAt(pack, u, v))
      return { kind: 'forest', h }
  }
  return { kind: 'unknown', isolated: true }
}

export function blocked(pack, x, y, margin) {
  return (
    occupied([{ ring: forecourt }], x, y, margin) ||
    occupied(pack.buildings, x, y, margin) ||
    occupied(
      pack.coverZones?.filter((z) => z.kind !== 'forest'),
      x,
      y,
      margin,
    )
  )
}

const percentile = (sorted, q) => sorted[Math.ceil(sorted.length * q) - 1] ?? null
// Keep the section boundaries used for the building join. Reduce all the
// side-band measurements on each visit rather than sampling its midpoint.
export function measureCover(pack, geo, samples, sections, roof = roofMask(pack, geo)) {
  const length = samples.at(-1).meters
  let i = 0
  for (const s of sections) {
    const heights = []
    let total = 0,
      valid = 0,
      isolated = 0,
      left = 0,
      right = 0,
      mapped = 0
    while (i < samples.length - 1 && samples[i].meters / length < s.end) {
      const p = samples[i++],
        q = samples[i]
      const heading = Math.atan2(q.x - p.x, p.z - q.z)
      for (const d of [-18, -12, -8, 8, 12, 18]) {
        const lon = geo.lon + (p.x + d * Math.cos(heading)) / geo.sx
        const lat = geo.lat - (p.z + d * Math.sin(heading)) / geo.sz
        const sample = coverSample(pack, lon, lat, 3, roof)
        total++
        if (sample.isolated) isolated++
        if (sample.kind === 'unknown') continue
        valid++
        if (sample.kind !== 'forest') continue
        if (d < 0) left++
        else right++
        if (sample.mapped) mapped++
        if (sample.h != null) heights.push(sample.h)
      }
    }
    s.validCover = total ? valid / total : 0
    // A missing height stays unknown. An isolated return has a value
    // but uncertain class. Only accept a classification that holds
    // regardless of how all isolated returns would be assigned.
    s.cover =
      total === 0 || valid + isolated < total
        ? 'unknown'
        : (left + right) * 3 >= total
          ? 'forest'
          : (left + right + isolated) * 3 < total
            ? 'open'
            : 'unknown'
    if (s.cover !== 'forest') continue
    heights.sort((a, b) => a - b)
    s.treeSide = left && right ? 'both' : left ? 'left' : 'right'
    s.treeDensity = (left + right) / total
    s.canopyM = percentile(heights, 0.5)
    s.canopyP90 = percentile(heights, 0.9)
    s.mappedCover = mapped === left + right
  }
}

export function reverseSide(side) {
  return side === 'left' ? 'right' : side === 'right' ? 'left' : side
}

// Reject a brief break in the tree line. Join neighboring open sections
// across cuts introduced by a way or surface change.
export function firstOpening(sections) {
  for (let i = 1; i < sections.length; i++) {
    const s = sections[i]
    if (s.cover !== 'open' || sections[i - 1].cover !== 'forest') continue
    for (let j = i; sections[j]?.cover === 'open'; j++) if (sections[j].end - s.start >= 12) return s
  }
}
