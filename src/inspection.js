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
  const candidates = []
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i]
    const dx = b.x - a.x,
      dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)))
    const gap = Math.hypot(x - a.x - t * dx, z - a.z - t * dz)
    candidates.push({ gap, m: a.d + (b.d - a.d) * t })
  }
  // Retain local minima. Adjacent edges clamped at a shared endpoint are
  // one visit, while the same coordinate later in the stage is another.
  const visits = []
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    if (c.gap > radius || c.gap > candidates[i - 1]?.gap || c.gap > candidates[i + 1]?.gap) continue
    if (!visits.length || c.m - visits.at(-1).m > 0.01) visits.push(c)
  }
  if (!visits.length) return []
  const closest = Math.min(...visits.map((c) => c.gap))
  return visits
    .filter((c) => c.gap <= closest + radius / 3)
    .sort((a, b) => Math.abs(a.m - current) - Math.abs(b.m - current))
    .map((c) => c.m)
}
