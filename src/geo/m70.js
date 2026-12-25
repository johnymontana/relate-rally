import { reverseBuildings } from '../graph/facts.js'
import { partition, flipSection } from './references.js'
import { inside } from './roads.js'
import { distance } from './presets.js'
import { measure } from '../graph/course.js'

// This is an editable search window. The planner still considers every road.
export const approach = [7.384, 43.97725, 7.392, 43.981]

export function gridHeight(pack, lon, lat) {
  if (!pack.heights?.length) return null
  const [w, s, e, n] = pack.bounds
  const col = Math.floor(((lon - w) / (e - w)) * pack.heights[0].length)
  const row = Math.floor(((n - lat) / (n - s)) * pack.heights.length)
  const digit = pack.heights[row]?.[col]
  return digit ? parseInt(digit, 36) : null
}

// Use an expanded exclusion around each footprint. Tall pixels on a roof
// are not canopy. Also reserve enough space for the crown of a nearby fir.
export function occupied(buildings, lon, lat, margin = 0) {
  return (buildings ?? []).some(({ ring }) => {
    if (inside([lon, lat], ring)) return true
    if (!margin) return false
    return ring.some(([x, y], i) => {
      const [u, v] = ring[(i + 1) % ring.length]
      const dx = (u - x) * 80100,
        dy = (v - y) * 111132
      const px = (lon - x) * 80100,
        py = (lat - y) * 111132
      const t = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy || 1)))
      return (px - t * dx) ** 2 + (py - t * dy) ** 2 < margin * margin
    })
  })
}

function coverAt(pack, samples, i, geo) {
  const p = samples[i],
    q = samples[i + 1]
  const heading = Math.atan2(q.x - p.x, p.z - q.z)
  let tall = 0
  for (const d of [-18, -12, -8, 8, 12, 18]) {
    const lon = geo.lon + (p.x + d * Math.cos(heading)) / geo.sx
    const lat = geo.lat - (p.z + d * Math.sin(heading)) / geo.sz
    const h = gridHeight(pack, lon, lat)
    if (h === null) return 'unknown'
    if (h >= 5 && !occupied(pack.buildings, lon, lat, 3)) tall++
  }
  return tall >= 2 ? 'forest' : 'open'
}

// Source distances are horizontal. Map them through the elevations of the
// ordered input before locating them on the smoothed, resampled driving line.
function wayEnds(route, ways) {
  const ends = []
  let flat = 0,
    driven = 0
  for (let i = 1; i < route.length; i++) {
    const step = distance(route[i - 1], route[i])
    flat += step
    driven += Math.hypot(step, route[i][2] - route[i - 1][2])
    while (ends.length < ways.length && ways[ends.length].end <= flat + 0.01) ends.push(driven)
  }
  return ways.map((way, i) => ({ ...way, end: (ends[i] ?? driven) / driven }))
}

export function compilePilot(course, geo, pack) {
  if (course.fictional || pack?.version !== 1 || !course.ways?.some((w) => pack.ways.includes(w.id)))
    return null
  const ways = wayEnds(course.route, course.ways)
  const samples = measure(geo.points)
  const length = samples.at(-1).meters
  const sections = []
  let index = 0
  for (let i = 0; i < samples.length - 1; i++) {
    const start = samples[i].meters / length,
      end = samples[i + 1].meters / length
    while (index + 1 < ways.length && (start + end) / 2 >= ways[index].end) index++
    const id = ways[index].id
    const cover = coverAt(pack, samples, i, geo)
    const prior = sections.at(-1)
    if (prior && prior.way === id && prior.cover === cover && (end - prior.start) * length <= 40) {
      prior.end = end
    } else {
      sections.push({ start, end, way: id, width: pack.ways.includes(id) ? pack.width : null, cover })
    }
  }
  if (course.linear) {
    const cuts = sections
      .filter((s, i) => i > 0 && sections[i - 1].cover !== s.cover)
      .map((s) => ({ start: s.start, end: s.start }))
    const calibrated = partition(course.linear, length, [...cuts, ...(course.materialRows ?? [])])
    let k = 0
    for (const s of calibrated) {
      while (k + 1 < sections.length && s.start >= sections[k].end) k++
      s.cover = sections[k].cover
      s.width = pack.ways.includes(s.way) ? pack.width : null
    }
    sections.splice(0, sections.length, ...calibrated)
  }
  // Retain a local fallback for browsers that cannot load the spatial worker.
  // The full join considers the original pack, never just these candidates.
  const buildings = []
  for (const b of pack.buildings ?? []) {
    const ring = b.ring.map(([x, y]) => [(x - geo.lon) * geo.sx, (geo.lat - y) * geo.sz])
    const near = []
    let j = 0
    for (const p of samples) {
      while (j + 1 < sections.length && p.meters >= sections[j].end * length) j++
      if (near.at(-1) !== j && ring.some(([x, z]) => (p.x - x) ** 2 + (p.z - z) ** 2 <= 100 ** 2))
        near.push(j)
    }
    if (near.length) buildings.push({ ...b, near })
  }
  if (!sections.some((s) => s.width)) return null
  // Freeze the small evidence snapshot in the save. Never fetch on race load.
  return {
    version: pack.version,
    sourceDate: pack.sourceDate,
    bounds: pack.bounds,
    heights: pack.heights,
    seed: 93712,
    sections,
    buildings,
  }
}

export function reversePilot(pilot) {
  const sections = pilot.sections.slice().reverse().map(flipSection)
  return { ...pilot, sections, buildings: reverseBuildings(pilot.buildings, sections.length) }
}
