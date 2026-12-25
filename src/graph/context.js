// Compile once against the directed geographic snapshot. A hint annotates an
// existing bend and never adds, removes or changes a scored Note.
const trusted = new Set(['mapped', 'confirmed', 'reviewed', 'imported'])
function transitions(rows, value, evidence, supported) {
  const runs = []
  for (const row of rows) {
    const key = value(row),
      source = evidence(row)
    const previous = runs.at(-1)
    if (key == null || !supported(source)) continue
    if (previous?.value === key && previous.end === row.start) {
      previous.end = row.end
      previous.sources.add(source)
    } else runs.push({ start: row.start, end: row.end, value: key, sources: new Set([source]) })
  }
  return runs.flatMap((r, i) => {
    const prev = runs[i - 1]
    if (!prev || prev.end !== r.start || prev.end - prev.start < 15 || r.end - r.start < 25) return []
    return [
      {
        at: r.start,
        before: prev.value,
        after: r.value,
        sources: [...new Set([...prev.sources, ...r.sources])],
      },
    ]
  })
}

function events(g, facts) {
  const observations = new Map(facts.observations.map((o) => [o.id, o]))
  const supported = (id) => {
    const o = observations.get(id)
    return o && !o.conflict && !o.ambiguous && trusted.has(o.confidence)
  }
  const list = []
  for (const r of transitions(
    g.sections,
    (s) => s.width,
    (s) => s.widthEvidence ?? 'width',
    supported,
  )) {
    if (r.before - r.after >= 1) list.push({ ...r, kind: 'width', label: 'Narrows', priority: 0 })
  }
  for (const r of transitions(
    g.surfaces,
    (s) => s.surface,
    (s) => s.evidence,
    supported,
  )) {
    if (r.before !== r.after) list.push({ ...r, kind: 'surface', label: 'Into ' + r.after, priority: 1 })
  }
  for (const v of g.bridgeViews) {
    // A structure may be passed twice. The sighting must identify a single
    // crossing on this approach, with independently supported structure type.
    const matches = g.crossings.filter(
      (c) => c.bridge === v.bridge && c.start >= v.start && c.start - v.end <= 50,
    )
    if (matches.length !== 1) continue
    const c = matches[0]
    list.push({
      kind: 'bridge',
      subject: c.bridge,
      at: c.start,
      exit: c.end,
      view: v,
      label: 'bridge',
      sources: [c.evidence, v.evidence],
      priority: 2,
    })
  }
  // Use a single unambiguous, signed-off station on the same approach.
  // Never use the nearest business name or an inferred sight line.
  for (const v of g.cues) {
    const places = g.landmarks.filter((p) => p.building === v.building)
    const stations = facts.stations.filter((p) => p.building === v.building)
    if (places.length !== 1 || stations.length !== 1) continue
    const p = stations[0],
      at = p.at * facts.length
    if (p.ambiguous || p.place !== places[0].place || at < v.start || at - v.end > 35) continue
    const label = places[0].category
    if (!['hotel', 'church', 'restaurant', 'school'].includes(label)) continue
    list.push({
      kind: 'place',
      subject: v.building,
      at,
      view: v,
      label,
      sources: [v.evidence, p.place],
      priority: 3,
    })
  }
  return list.sort((a, b) => a.priority - b.priority || a.at - b.at)
}

// Describe the grade the car actually encounters. Require a sustained
// slope across both sides of the apex and skip gaps in the sample chain.
function profileEvent(call, samples) {
  const at = call.meters
  const span = samples.filter((s) => s.meters >= at - 22 && s.meters <= at + 22)
  if (span.length < 3 || span[0].meters > at - 18 || span.at(-1).meters < at + 18) return
  const apex = samples[call.seq]
  const slope = (a, b) => (b.y - a.y) / (b.meters - a.meters)
  const a = slope(span[0], apex),
    b = slope(apex, span.at(-1))
  if (span.some((p, i) => i && p.meters - span[i - 1].meters > 5)) return
  const label =
    a >= 0.04 && b <= -0.04
      ? 'Crest'
      : Math.min(a, b) >= 0.09
        ? 'Steep climb'
        : Math.max(a, b) <= -0.09
          ? 'Steep descent'
          : null
  if (label) return { kind: 'grade', label, at, sources: ['grade'] }
}

export function schedule(calls, g, facts, samples = []) {
  if (!g || !facts || facts.fictional) return []
  const candidates = events(g, facts)
  const hints = [],
    used = new Set()
  const grade = facts.observations.find((o) => o.id === 'grade')
  const useGrade = grade && !['unknown', 'fictional'].includes(grade.confidence)
  const lastGrade = new Map()
  for (const call of calls) {
    if (call.direction === 'finish') continue
    // Lower grades are tighter bends. Budget at least one second to read
    // at the nominal approach speed, then leave the apex warning on its own.
    const speed = call.grade <= 2 ? 16 : call.grade <= 4 ? 20 : 25
    const apex = call.meters
    const slope = useGrade && profileEvent(call, samples)
    const options =
      slope && apex - (lastGrade.get(slope.label) ?? -Infinity) > 300 ? [...candidates, slope] : candidates
    for (const e of options) {
      const exit = e.exit ?? e.at
      if (e.at < call.from || used.has(e) || apex - exit > 45 || e.at - apex > 24) continue
      if (!e.view && e.at > apex) continue
      const start = Math.max(call.from, apex - 5 * speed, e.view?.start ?? 0)
      const end = Math.min(apex - 12, e.at - 3, e.view?.end ?? Infinity)
      if (end - start < speed || start - (hints.at(-1)?.end ?? -Infinity) < 40) continue
      const label = !e.view
        ? e.label
        : exit < apex
          ? 'After ' + e.label
          : e.at > apex
            ? 'Before ' + e.label
            : 'At ' + e.label
      hints.push({
        seq: call.seq,
        apex,
        start,
        end,
        at: e.at,
        kind: e.kind,
        label,
        sources: e.sources,
        ...(e.subject && { subject: e.subject }),
      })
      if (e.kind === 'grade') lastGrade.set(e.label, apex)
      used.add(e)
      break
    }
  }
  return hints
}

export function hintAt(hints, m) {
  if (!hints?.length) return
  let lo = 0,
    hi = hints.length
  while (lo < hi) {
    const i = (lo + hi) >> 1
    if (hints[i].end <= m) lo = i + 1
    else hi = i
  }
  const hint = hints[lo]
  if (hint && hint.start <= m && m < hint.end) return hint
}

// The HUD never replays a missed event. Backtracking, a large jump or a
// recovery suppresses the current window until a different bend or restart.
export function hintReader(hints) {
  let previous,
    skipThrough = -1
  function read(m, reverse = false) {
    const hint = hintAt(hints, m)
    if (reverse || (previous !== undefined && (m < previous - 0.1 || m - previous > 35)))
      skipThrough = Math.max(skipThrough, previous ?? m, hint?.end ?? m)
    previous = m
    return hint && hint.start > skipThrough ? hint.label : ''
  }
  read.reset = (m) => {
    previous = m
    skipThrough = m === undefined ? -1 : Math.max(skipThrough, hintAt(hints, m)?.end ?? m)
  }
  return read
}
