// Pack preparation only. A proposal never changes a road, footprint or measurement.
const order = (a, b) => a.id.localeCompare(b.id)
function complete(result, page = false) {
  if (
    (result.status !== 'complete' &&
      !(page && result.status === 'window' && Number.isInteger(result.nextOffset))) ||
    result.skipped ||
    result.warnings?.length
  )
    throw Error(
      'Incomplete ' +
        [result.tool, result.status, result.skipped, result.nextOffset, result.warnings, result.message].join(
          ' ',
        ),
    )
}

export async function importEvidence(db, label, rows) {
  const features = [...rows].sort(order).map(({ id, geometry, ref, level }) => ({
    type: 'Feature',
    geometry,
    properties: { sourceKey: id, ref, level },
  }))
  const input = new File([JSON.stringify({ type: 'FeatureCollection', features })], label + '.geojson')
  const result = await db.run('geo-import', { label, key: 'sourceKey', strict: true }, input)
  complete(result)
  if (result.nodesCreated !== rows.length) throw Error('Incomplete ' + label)
}

export async function proposals(db, from, to, count) {
  const all = new Map()
  let cursor = 0
  do {
    const result = await db.run('geo-enrich', {
      from,
      to,
      predicate: 'match',
      'distance-m': 7,
      'min-score': '0',
      'match-margin': '0.05',
      'from-cursor': cursor,
    })
    complete(result, true)
    for (const row of result.details.matches) {
      if (all.has(row.source.key)) throw Error('Repeated proposal')
      all.set(row.source.key, row.candidates)
    }
    if (result.nextOffset != null && result.nextOffset <= cursor) throw Error('Stalled proposal cursor')
    cursor = result.nextOffset
  } while (cursor != null)
  if (all.size !== count) throw Error('Incomplete proposal window ' + all.size + ' of ' + count)
  return all
}

// Work in a single east/north frame centred on the short source window.
// Repeated projections on adjacent edges are normal. Equally good projections
// many metres apart can be opposite sides of a switchback.
function alignment(db, line, target) {
  const [x, y] = line[0],
    scale = 111320 * Math.cos((y * Math.PI) / 180)
  const metres = ([u, v]) => [(u - x) * scale, (v - y) * 111132]
  const path = line.map(metres)
  const points = []
  for (let i = 1; i < path.length; i++) {
    const [a, b] = path[i - 1],
      dx = path[i][0] - a,
      dy = path[i][1] - b
    const count = Math.ceil(Math.hypot(dx, dy) / 4)
    for (let j = 0; j < count; j++) points.push([a + (dx * j) / count, b + (dy * j) / count])
  }
  points.push(path.at(-1))
  const projected = db.project(
    { frame: 'local', geometry: { type: 'LineString', coordinates: target.map(metres) } },
    points.map((at) => ({ at })),
    7,
  )
  let direction = 0,
    residual = 0,
    prior
  for (const [i, { candidates }] of projected.entries()) {
    const best = candidates[0]
    if (
      !best ||
      candidates.some(
        (p) => p.residualM <= best.residualM + 1.5 && Math.abs(p.distanceM - best.distanceM) > 10,
      )
    )
      return null
    residual = Math.max(residual, best.residualM)
    if (prior) {
      const advance = best.distanceM - prior.distanceM
      const step = Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
      if (Math.abs(advance) > step + 2 || direction * advance < -0.5) return null
      if (Math.abs(advance) > 0.5) direction = Math.sign(advance)
    }
    prior = best
  }
  const first = projected[0].candidates[0]
  const along = Math.abs(prior.distanceM - first.distanceM)
  const length = points
    .slice(1)
    .reduce((s, p, i) => s + Math.hypot(p[0] - points[i][0], p[1] - points[i][1]), 0)
  if (!direction || along < length * 0.8 || along > length * 1.2) return null
  return { direction, residual, range: [first.fraction, prior.fraction] }
}

export function evaluate(db, field, sources, targets, matches) {
  const lookup = new Map(targets.map((t) => [t.id, t]))
  const uses = new Map()
  const rows = [...sources].sort(order).map((source) => {
    const candidates = matches
      .get(source.id)
      .map(({ target, score, compatible, components }) => {
        const item = lookup.get(target.key)
        if (!item) throw Error('Missing candidate ' + target.key)
        const value = item.value
        const base = { id: item.id, score, components, compatible, value }
        if (field === 'height') {
          const strong =
            compatible &&
            components.iou >= 0.65 &&
            Math.min(components.fromCoverage, components.toCoverage) >= 0.7
          if (components.fromCoverage >= 0.2 && components.toCoverage >= 0.2)
            uses.set(item.id, (uses.get(item.id) ?? 0) + 1)
          return { ...base, eligible: strong }
        }
        const aligned =
          compatible &&
          components.referenceAgreement !== false &&
          components.fromCoverage >= 0.95 &&
          alignment(db, source.geometry.coordinates, item.geometry.coordinates)
        // Short windows can lie inside much longer target segments. Penalize
        // lateral residual independently of the symmetric whole-line score.
        return {
          ...base,
          aligned,
          eligible: !!aligned,
          rank: aligned?.direction
            ? 0.5 * components.fromCoverage + 0.25 * score + 0.25 * (1 - aligned.residual / 7)
            : 0,
        }
      })
      .sort(
        (a, b) =>
          Number(b.eligible) - Number(a.eligible) || (b.rank ?? b.score) - (a.rank ?? a.score) || order(a, b),
      )
    const [best, second] = candidates
    let outcome = 'unmatched'
    if (best?.eligible) {
      const tie = second?.eligible && (best.rank ?? best.score) - (second.rank ?? second.score) < 0.05
      outcome = tie ? 'ambiguous' : 'unique'
    } else if (candidates.length) outcome = 'rejected'
    if (
      field === 'height' &&
      candidates.filter((c) => c.components.fromCoverage >= 0.2 && c.components.toCoverage >= 0.2).length > 1
    )
      outcome = 'ambiguous'
    return {
      id: source.id,
      subject: source.subject ?? source.id,
      span: source.span,
      field,
      original: source.value,
      conflict:
        source.value > 0 && candidates.some((c) => c.eligible && c.value > 0 && c.value !== source.value),
      outcome,
      candidates,
    }
  })
  if (field === 'height')
    for (const row of rows) {
      if (
        row.candidates.some(
          (c) => uses.get(c.id) > 1 && c.components.fromCoverage >= 0.2 && c.components.toCoverage >= 0.2,
        )
      )
        row.outcome = 'ambiguous'
    }
  return rows
}

// A review selects a specific proposed field for this version of BOTH inputs.
// Reordered data is harmless. A changed value, span or revision needs review.
export function decisions(rows, releases, reviews) {
  const accepted = []
  for (const row of rows) {
    const entries = reviews.filter((r) => r.id === row.id && r.field === row.field)
    if (entries.length !== 1 || !['unique', 'ambiguous'].includes(row.outcome)) continue
    const [review] = entries
    const chosen = row.candidates.find((c) => c.id === review.target)
    if (
      !chosen?.eligible ||
      !Number.isFinite(chosen.value) ||
      chosen.value <= 0 ||
      review.sourceRelease !== releases.source ||
      review.targetRelease !== releases.target ||
      review.value !== chosen.value ||
      JSON.stringify(review.span) !== JSON.stringify(row.span) ||
      !review.method?.trim()
    )
      continue
    if (row.original > 0 && row.original !== chosen.value && !review.resolveConflict) continue
    accepted.push({
      ...review,
      subject: row.subject,
      score: chosen.score,
      range: chosen.aligned?.range,
      original: row.original,
    })
  }
  // Even manual review cannot silently add a whole height to multiple wings.
  return accepted.filter(
    (r) => r.field !== 'height' || accepted.filter((s) => s.target === r.target).length === 1,
  )
}

export async function reviewLayer(db, from, to, rows, accepted, releases) {
  const facts = accepted.map((r) => ({
    from: r.id,
    to: r.target,
    predicate: r.field === 'width' ? 'WIDTH_FROM' : 'HEIGHT_FROM',
    evidence: r,
  }))
  const scope = {
    owner: 'rally',
    operation: 'review',
    partition: from,
    version: '1',
    datasets: releases,
    parameters: 'source-review-v1',
    expectedRevision: 0,
    complete: true,
    fromCount: new Set(facts.map((f) => f.from)).size,
    toCount: new Set(facts.map((f) => f.to)).size,
    factCount: facts.length,
  }
  const result = await db.reconcile({ from, to }, scope, facts)
  complete(result)
  const exported = await db.run('geo-export', { label: from, format: 'geojson' })
  complete(exported)
  const layer = JSON.parse(exported.out)
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const f of layer.features) {
    const row = byId.get(f.properties.key)
    if (!row) throw Error('Unknown review feature')
    f.properties = { ...row, accepted: accepted.find((r) => r.id === row.id) ?? null }
  }
  if (layer.features.length !== rows.length) throw Error('Incomplete review export')
  return layer
}
