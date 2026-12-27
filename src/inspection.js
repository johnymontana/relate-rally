import { pickVisits } from './geo/picks.js'

// All views use the same driven metre, including repeated positions on the
// map. Keep this module free of DOM, provider and database access.
export function inspectAt(profile, metres) {
  const { road, calls, facts } = profile
  const m = Math.max(0, Math.min(metres, road.length))
  const { sections, surfaces, cues, places, crossings, forests } = road.geography
  const contains = (r) => m >= r.start && m < r.end
  const section = sections.find(contains) ?? sections.at(-1)
  const material = surfaces.find(contains) ?? surfaces.at(-1)
  const p = road.at(m)
  const note = calls.find((n) => n.meters > m) ?? calls.at(-1)
  const visible = cues.find((v) => v.end > m)
  const sight = road.geography.estimates.find(contains)
  const stand = forests.find(contains) ?? (m === road.length ? forests.find((r) => r.end === m) : undefined)
  return {
    m,
    p,
    section,
    material,
    note,
    visible,
    sight,
    assessment: road.geography.sightLines?.find(contains),
    outlook: road.geography.outlooks?.find(contains),
    height: facts.altitude + p.y,
    grade: 100 * Math.tan(p.slope),
    forest: !!stand,
    stand,
    bridge: crossings.find(contains),
    nearby: places.filter((r) => r.seq === section.seq),
  }
}

export function mapVisits(samples, x, z, radius, current) {
  // Picking still works after the spatial worker closes. Only project
  // edges within the tap radius and group them with the same visit policy.
  const coordinates = samples.map((p) => [p.x, p.z])
  const line = { frame: 'rally-xz', geometry: { type: 'LineString', coordinates } }
  const candidates = []
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i]
    const dx = b.x - a.x,
      dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    const gap = Math.hypot(x - a.x - t * dx, z - a.z - t * dz)
    if (gap <= radius)
      candidates.push({
        component: 0,
        level: null,
        edge: i - 1,
        edgeFraction: t,
        distanceM: a.d + (b.d - a.d) * t,
        residualM: gap,
      })
  }
  const visits = pickVisits(line, [x, z], candidates)
  const closest = visits.reduce((m, hit) => Math.min(m, hit.residualM), Infinity)
  return visits
    .filter((c) => c.residualM <= closest + radius / 3)
    .map((c) => c.distanceM)
    .sort((a, b) => Math.abs(a - current) - Math.abs(b - current))
}
