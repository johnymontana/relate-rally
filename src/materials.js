import { resolveObservations } from '@johnymontana/spatially-relate/analysis'

// Grip follows garage order (Works, Alpine, Tarmac, Arctic). Rendering
// quality can change the cosmetic response but never these coefficients.
export const mappedMaterials = {
  asphalt: { grip: [1.15, 1.07, 1.23, 0.99], loose: false, shake: 0.005, bump: 0.025 },
  gravel: { grip: [0.78, 0.88, 0.71, 0.74], loose: true, shake: 0.013, bump: 0.04 },
  dirt: { grip: [0.68, 0.79, 0.61, 0.65], loose: true, shake: 0.013, bump: 0.035 },
}

// Snow cover and ice are temporary race conditions. Keep them out of
// imported road observations and permanent surface corrections.
export const materials = {
  ...mappedMaterials,
  snow: { grip: [0.5, 0.56, 0.44, 0.71], loose: true, shake: 0.009, bump: 0.03 },
  ice: { grip: [0.32, 0.35, 0.29, 0.56], loose: false, shake: 0.003, bump: 0.015 },
}

export function classifySurface(tags) {
  const rawSurface = typeof tags.surface === 'string' ? tags.surface.trim().slice(0, 255) : ''
  const tag = rawSurface.toLowerCase()
  const tracktype = String(tags.tracktype ?? '').slice(0, 32)
  const roadClass = String(tags.highway ?? '').slice(0, 48)
  const track = roadClass === 'track'
  const inferred =
    track && tracktype !== 'grade1' ? (/^grade[45]$/.test(tracktype) ? 'dirt' : 'gravel') : 'asphalt'
  let surface
  if (/^(dirt|earth|grass|ground|mud|sand|clay)$/.test(tag)) surface = 'dirt'
  if (/^(gravel|pebblestone|fine_gravel|compacted|unpaved|rock)$/.test(tag)) surface = 'gravel'
  if (/^(asphalt|paved|concrete|concrete:lanes|concrete:plates|paving_stones|sett|cobblestone)$/.test(tag))
    surface = 'asphalt'
  return {
    surfaceClass: surface == null ? 'unknown' : surface === 'asphalt' ? 'paved' : 'unpaved',
    surface: surface ?? inferred,
    inferredSurface: !surface,
    rawSurface,
    roadClass,
    tracktype,
    surfaceEvidence: surface ? 'mapped' : tag ? 'unsupported' : 'inferred',
  }
}

export const evidenceWeight = (e) => (e.surfaceEvidence === 'unsupported' ? 0 : e.inferredSurface ? 0.5 : 1)

// Input ranges have already been matched to one directed visit and converted
// to normalized driven distance. Policy resolves only the selected span.
// Explicit edits outrank reviewed observations, then imported intervals.
const rank = { edited: 3, reviewed: 2, imported: 1 }
export function compileMaterials(linear, claims = [], fictional = false) {
  const ids = new Set()
  const byVisit = new Map()
  for (const c of claims) {
    const v = linear.visits[c.visit]
    if (
      !v ||
      v.visit !== c.visit ||
      typeof c.id !== 'string' ||
      !c.id.trim() ||
      ids.has(c.id) ||
      !Object.hasOwn(rank, c.quality) ||
      !Object.hasOwn(mappedMaterials, c.surface) ||
      !(v.start <= c.start && c.start < c.end && c.end <= v.end) ||
      !Number.isFinite(c.start) ||
      !Number.isFinite(c.end) ||
      !c.provider ||
      !c.release
    )
      throw new Error('Invalid surface claim ' + c.id)
    ids.add(c.id)
    if (!byVisit.has(c.visit)) byVisit.set(c.visit, [])
    byVisit.get(c.visit).push(c)
  }
  const rows = [],
    spans = []
  function add(v, start, end, piece) {
    const evidence = fictional
      ? 'practice'
      : piece?.state === 'conflict'
        ? 'conflict'
        : piece?.selected
          ? 'material/' + piece.selected
          : (v.surfaceEvidence ?? (v.inferred ? 'inferred' : 'mapped'))
    const surface = fictional ? v.surface : (piece?.value ?? v.surface)
    const active = piece?.observations
    rows.push({
      start,
      end,
      surface,
      evidence,
      way: v.way,
      ...(active?.length && { claims: active.map((c) => 'material/' + c.id) }),
    })
    if (spans.at(-1)?.surface === surface) spans.at(-1).end = end
    else spans.push({ surface, end })
  }
  for (const v of linear.visits) {
    const local = byVisit.get(v.visit)
    if (!local) {
      add(v, v.start, v.end)
      continue
    }
    // Resolve in visit-local metres. Keep each original fraction exactly
    // for the race, including tiny patches and boundaries shared by visits.
    const length = linear.anchors?.at(-1)?.[1] ?? 1
    const fractions = new Map([[0, v.start]])
    function metres(fraction) {
      const m = (fraction - v.start) * length
      fractions.set(m, fraction)
      return m
    }
    const visit = String(v.visit)
    const [{ pieces }] = resolveObservations(
      [{ id: visit, lengthM: metres(v.end) }],
      local.map((c) => ({
        id: c.id,
        visit,
        field: 'surface',
        startM: metres(c.start),
        endM: metres(c.end),
        value: c.surface,
        priority: rank[c.quality],
      })),
    )
    for (const piece of pieces) add(v, fractions.get(piece.startM), fractions.get(piece.endM), piece)
  }
  return { rows, spans }
}
