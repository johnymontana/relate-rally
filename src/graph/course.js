// Coordinates are Three.js world meters, Y up, with -Z straight ahead.
export function measure(points) {
  if (points.length < 2) throw new Error('A stage needs at least two points.')
  let meters = 0
  const samples = points.map(({ x, y, z }, seq) => {
    if (![x, y, z].every(Number.isFinite)) throw new Error('Invalid stage coordinates.')
    if (seq > 0) {
      const prev = points[seq - 1]
      meters += Math.hypot(x - prev.x, y - prev.y, z - prev.z)
    }
    return { x, y, z, seq, meters }
  })
  if (!meters) throw new Error('The stage has no length.')
  return samples
}

// Estimate curvature over a fixed distance rather than a fixed number of
// samples so the same road gives similar calls at different map resolutions.
export function paceNotes(samples) {
  const bends = []
  let before = 0,
    after = 1
  for (let i = 1; i < samples.length - 1; i++) {
    const p = samples[i]
    while (before < i - 1 && samples[before + 1].meters < p.meters - 24) before++
    while (after < samples.length - 1 && samples[after].meters < p.meters + 24) after++
    const dx = p.x - samples[before].x,
      dz = p.z - samples[before].z
    const ex = samples[after].x - p.x,
      ez = samples[after].z - p.z
    const turn = (Math.atan2(dx * ez - dz * ex, dx * ex + dz * ez) * 180) / Math.PI
    const angle = Math.abs(turn)
    if (angle < 10) continue
    const direction = turn > 0 ? 'right' : 'left'
    const last = bends.at(-1)
    if (last && last.direction === direction && p.meters - last.end < 24) {
      last.end = p.meters
      if (angle > last.angle) Object.assign(last, { angle, apex: i })
    } else {
      bends.push({ direction, angle, apex: i, end: p.meters })
    }
  }

  const notes = bends.map(({ direction, angle, apex }) => ({
    direction,
    grade: 1 + [105, 72, 48, 32, 18].filter((limit) => angle < limit).length,
    seq: apex,
  }))
  notes.push({ direction: 'finish', grade: 0, seq: samples.length - 1 })
  notes.forEach((note, i) => {
    note.from = i === 0 ? 0 : samples[notes[i - 1].seq].meters
  })
  return notes
}

// Surface boundaries are relative to total route length. Reversing changes
// the direction of travel while preserving the length of each section.
export function reverseSurfaces(spans) {
  return spans
    ?.map(({ surface }, i) => ({
      surface,
      end: i ? 1 - spans[i - 1].end : 1,
    }))
    .reverse()
}
