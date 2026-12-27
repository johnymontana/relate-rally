// Offline evidence review only. Never store the source record in the graph.
import { projectionVisits } from '@johnymontana/spatially-relate/analysis'
import { importEvidence } from './correspondence.js'
import { lineReference } from './encounters.js'

const finite = Number.isFinite
const heading = ([x, y]) => ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360
const delta = (a, b) => ((a - b + 540) % 360) - 180
const eastNorth = (geo, [lon, lat]) => [(lon - geo.lon) * geo.sx, (lat - geo.lat) * geo.sz]
const date = (s) =>
  typeof s === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  finite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s

function allowed(item, today) {
  const r = item?.rights
  if (!Number.isSafeInteger(item?.version) || item.version < 1 || item.version > 9999) return false
  return (
    r?.consent === true &&
    r?.redacted === true &&
    r?.review === true &&
    r?.derive === true &&
    r?.retainSemantic === true &&
    r?.withdrawn === false &&
    ['synthetic', 'local-permission'].includes(r.license) &&
    date(today) &&
    date(item.captured) &&
    date(r.expires) &&
    item.captured <= today &&
    today < r.expires
  )
}

// A fixed public slot labels the observation. Filenames, EXIF, camera coordinates,
// user identifiers and free text cannot become scopes, evidence or reasons.
export async function candidates(db, geo, target, item, today, review) {
  if (!allowed(item, today)) return []
  const p = item.camera
  if (
    !Array.isArray(p?.location) ||
    p.location.length !== 2 ||
    !p.location.every(finite) ||
    ![p.heading, p.fov, p.errorM, p.errorDeg].every(finite) ||
    p.heading < 0 ||
    p.heading >= 360 ||
    p.fov < 1 ||
    p.fov > 160 ||
    p.errorM < 0 ||
    p.errorM > 20 ||
    p.errorDeg < 0 ||
    p.errorDeg > 45
  )
    return []
  if (Math.abs(p.location[0]) > 180 || Math.abs(p.location[1]) > 90) return []
  const at = eastNorth(geo, p.location)
  const point = eastNorth(geo, target.point)
  const ray = point.map((x, i) => x - at[i])
  const distance = Math.hypot(...ray)
  if (distance <= p.errorM || distance > 120) return []
  const angle = Math.abs(delta(heading(ray), p.heading))
  const margin = p.errorDeg + (Math.asin(p.errorM / distance) * 180) / Math.PI
  if (angle > p.fov / 2 + margin) return []
  const line = lineReference(geo)
  const [result] = db.project(line.route, [{ at }], p.errorM + 2)
  const { visits: candidates } = projectionVisits(line.route, at, result.candidates)
  const visits = []
  for (const c of candidates.sort((a, b) => a.residualM - b.residualM || a.edge - b.edge)) {
    const start = line.coordinates[c.edge],
      end = line.coordinates[c.edge + 1]
    const dir = end.map((x, i) => x - start[i])
    const length = Math.hypot(...dir)
    if (length < 1e-6) continue
    const turn = Math.abs(delta(p.heading, heading(dir)))
    if (turn > 90 + p.errorDeg) continue
    const offset = (dir[0] * (point[1] - start[1]) - dir[1] * (point[0] - start[0])) / length
    const station = Math.round(line.fraction(c.edge, c.edgeFraction) * line.length)
    // Collapse neighboring projections only along the same directed approach.
    // A folded-back edge remains a separate candidate even near a switchback.
    const bearing = heading(dir)
    if (
      visits.some(
        (v) =>
          Math.abs(v.station - station) < Math.max(6, p.errorM * 2) &&
          Math.abs(delta(bearing, v.bearing)) < 30,
      )
    )
      continue
    visits.push({
      bearing,
      station,
      side: Math.abs(offset) <= p.errorM ? 'unclear' : offset > 0 ? 'left' : 'right',
      uncertain: turn + p.errorDeg >= 90 || angle + margin >= p.fov / 2 || Math.abs(offset) <= p.errorM,
    })
  }
  if (!visits.length) return []
  // Only an explicitly authorized local reviewer sees the material. No URL reader.
  let resultOfReview
  try {
    resultOfReview = await review?.()
  } catch {
    // Never include a provider error (it may contain an identifier) in output.
    return []
  }
  if (!['light', 'ochre', 'dark'].includes(resultOfReview?.facade)) return []
  return visits.map((v) => ({
    station: v.station,
    side: v.side,
    ambiguous: visits.length !== 1 || v.uncertain || p.levelUncertain !== false,
    landmark: target.id,
    version: item.version,
    source: 'view-1',
    capture: item.captured,
    expiry: item.rights.expires,
    license: item.rights.license,
    permitted: 'local review',
    errorM: p.errorM,
    errorDeg: p.errorDeg,
    facade: resultOfReview.facade,
    scale: 'unverified',
    visibility: 'unverified',
  }))
}

export async function reviewSession(db, geo, landmark) {
  // The two layers carry only the public landmark position. The private view
  // can be removed without deleting the independently sourced footprint.
  const geometry = { type: 'Point', coordinates: landmark.point }
  await importEvidence(db, 'Landmark', [{ id: landmark.id, geometry }])
  await importEvidence(db, 'Observation', [{ id: 'view-1', geometry }])
  let revision = 0
  return async function refresh(item, today, review, decision) {
    const proposals = await candidates(db, geo, landmark, item, today, review)
    const known = proposals.length === 1 && !proposals[0].ambiguous ? proposals[0] : null
    const approve =
      known &&
      decision?.action === 'approve' &&
      decision?.reason === 'facade-visible' &&
      decision?.version === known.version &&
      decision?.target === known.landmark &&
      decision?.capture === known.capture &&
      decision?.facade === known.facade &&
      decision?.station === known.station &&
      decision?.side === known.side
    const assertion = approve ? { ...known, reason: 'facade-visible', class: 'facade-tone' } : null
    const facts = assertion
      ? [{ from: landmark.id, to: 'view-1', predicate: 'FACADE_FROM', evidence: assertion }]
      : []
    const scope = {
      owner: 'rally',
      operation: 'street-review',
      partition: landmark.id,
      version: '1',
      datasets: { landmark: 'm70', source: 'local-review' },
      parameters: 'facade-v1',
      expectedRevision: revision,
      complete: true,
      fromCount: facts.length,
      toCount: facts.length,
      factCount: facts.length,
    }
    const report = await db.reconcile({ from: 'Landmark', to: 'Observation' }, scope, facts)
    const diff = report.details.diff
    if (report.status !== 'complete' || report.skipped || report.warnings?.length || !diff)
      throw Error('Incomplete review')
    revision = diff.revision
    return {
      proposals,
      assertion,
      landmark: assertion ? { ...landmark, facade: assertion.facade } : landmark,
      changes: { added: diff.added, removed: diff.removed, updated: diff.updated },
    }
  }
}
