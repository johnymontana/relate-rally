// Independent local assessment. Raw surveys and diagnostic exports stay outside the web pack.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { openSpatial } from '@johnymontana/spatially-relate'
import { evaluate, importEvidence, proposals, decisions, reviewLayer } from '../src/geo/correspondence.js'
import { distance } from '../src/geo/presets.js'
import pilot from '../src/geo/m70.json' with { type: 'json' }

const dir = process.argv[2]
const read = (name) => readFileSync(join(dir, name))
const sha = (data) => createHash('sha256').update(data).digest('hex')
const JSONfile = (name, data) => writeFileSync(join(dir, name), JSON.stringify(data) + '\n')
const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
const db = await openSpatial({
  relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
  ontology: false,
})
const extra = process.argv[3] ? JSON.parse(readFileSync(process.argv[3])) : []
const withCorrections = (prior) => [
  ...prior.filter((p) => !extra.some((r) => r.id === p.id && r.field === p.field)),
  ...extra,
]
const totals = (rows) =>
  Object.fromEntries(
    ['unique', 'unmatched', 'rejected', 'ambiguous'].map((status) => [
      status,
      rows.filter((r) => r.outcome === status).length,
    ]),
  )

function windows(ways) {
  const rows = []
  for (const way of ways) {
    const { line, wayId } = way
    const held = /^[MD] \d+$/.test(way.name) ? way.name.replace(' ', '') : null
    if (!held && !pilot.ways.includes(wayId)) continue
    const [x, y] = line[0],
      sx = 111320 * Math.cos((y * Math.PI) / 180)
    const local = {
      frame: 'road',
      geometry: { type: 'LineString', coordinates: line.map(([u, v]) => [(u - x) * sx, (v - y) * 111132]) },
    }
    const m = line.slice(1).reduce((total, p, i) => total + distance(line[i], p), 0)
    const count = Math.ceil(m / 25)
    for (let i = 0; i < count; i++) {
      const span = [i / count, (i + 1) / count]
      const cut = db.substring(local, ...span, 'fraction')
      const coordinates = cut.parts[0].geometry.coordinates.map(([u, v]) => [x + u / sx, y + v / 111132])
      rows.push({
        id: wayId + '/' + i,
        subject: wayId,
        held,
        span,
        metres: m / count,
        geometry: { type: 'LineString', coordinates },
      })
    }
  }
  return rows
}

// These approvals apply only to the exact input snapshots reviewed for M70.
// A new byte stream can generate proposals, never inherit an approval.
const network = '74daf9bf9539240e397a50d5edd0f122b88c25126dbd66e64a6720dd389ddd66'
const survey = 'd70dacc585b9cb09dd6285c5f6be3a5fb4c58a1a25cf671079b2f78a2d4b5137'
const outlines = '87ea4c57ec875d5e9f41431ce349860185601d8110384e49352d094b0ff0e145'
const roofs = 'd37b4852819ac31a41de5d07f1aa235cefb4a38416aa5505d370599a9955c16c'

async function roads() {
  const data = readFileSync('public/geo/roads.json.gz'),
    raw = read('bdturini')
  const osm = JSON.parse(gunzipSync(data))
  const releases = { source: sha(data), target: sha(raw) }
  const sources = windows(osm.ways)
  const targets = JSON.parse(raw).features.map(({ properties: p, geometry: g }) => ({
    id: p.cleabs,
    ref: p.cpx_numero ?? undefined,
    level: /^-?\d+$/.test(String(p.position_par_rapport_au_sol))
      ? Number(p.position_par_rapport_au_sol)
      : undefined,
    value: p.largeur_de_chaussee,
    geometry: { type: 'LineString', coordinates: g.coordinates.map((p) => p.slice(0, 2)) },
  }))
  await importEvidence(db, 'RoadWindow', sources)
  await importEvidence(db, 'RoadSurvey', targets)
  const matches = await proposals(db, 'RoadWindow', 'RoadSurvey', sources.length)
  const rows = evaluate(db, 'width', sources, targets, matches)
  const single = new Set(
    JSON.parse(raw)
      .features.filter((f) => f.properties.nature === 'Route à 1 chaussée')
      .map((f) => f.properties.cleabs),
  )
  const refs = new Map(targets.map((t) => [t.id, t.ref]))
  const byId = new Map(sources.map((s) => [s.id, s]))
  const held = rows.filter((r) => byId.get(r.id).held)
  const predicted = held.filter((r) => r.outcome === 'unique')
  const falseMatches = predicted.filter((r) => refs.get(r.candidates[0].id) !== byId.get(r.id).held)
  const length = (rows) => Math.round(rows.reduce((m, r) => m + byId.get(r.id).metres, 0))
  const approved = rows
    .filter(
      (row) =>
        pilot.ways.includes(row.subject) &&
        row.outcome === 'unique' &&
        single.has(row.candidates[0].id) &&
        refs.get(row.candidates[0].id) === 'M70',
    )
    .map((row) => ({
      id: row.id,
      target: row.candidates[0].id,
      span: row.span,
      field: 'width',
      value: pilot.width,
      method: 'Reviewed M70 single carriageway · geometric support',
      sourceRelease: network,
      targetRelease: survey,
    }))
  const reviewed = decisions(rows, releases, withCorrections(approved))
  const layer = await reviewLayer(db, 'RoadWindow', 'RoadSurvey', rows, reviewed, releases)
  JSONfile('roads-review.geojson', { ...layer, releases })
  if (!extra.length && reviewed.length) {
    const spans = reviewed
      .map((r) => ({
        way: r.subject,
        start: r.span[0],
        end: r.span[1],
        id: r.target,
        residual: Number(rows.find((row) => row.id === r.id).candidates[0].aligned.residual.toFixed(2)),
      }))
      .sort((a, b) => a.way - b.way || a.start - b.start)
    const merged = []
    for (const r of spans) {
      const prior = merged.at(-1)
      if (prior && prior.way === r.way && prior.end === r.start && prior.id === r.id) {
        prior.end = r.end
        prior.residual = Math.max(prior.residual, r.residual)
      } else merged.push(r)
    }
    JSONfile('width-support.json', {
      network,
      survey,
      accessed: pilot.sourceDate,
      width: pilot.width,
      spans: merged,
    })
  } else JSONfile('width-support.json', { pendingReview: true })
  console.log({
    road: totals(rows),
    held: totals(held),
    falseMatches: falseMatches.map((r) => r.id),
    heldMetres: length(held),
    predictedMetres: length(predicted),
    accepted: reviewed.length,
  })
}

async function buildings() {
  const raw = read('bdbuild'),
    parquet = read('ovbuild.parquet')
  const releases = { source: sha(parquet), target: sha(raw) }
  const result = await db.run(
    'overture-to-graph',
    { theme: 'buildings', field: ['height'], provenance: true },
    new File([parquet], 'type=building/b.parquet'),
  )
  if (result.status !== 'complete' || result.skipped) throw Error('Incomplete building extract')
  const { rows: sources } = await db.query('MATCH (b:Building) RETURN b.key AS id, b.height AS value')
  const targets = JSON.parse(raw).features.map(({ properties: p, geometry: g }) => ({
    id: p.cleabs,
    value: p.hauteur,
    geometry: {
      type: 'MultiPolygon',
      coordinates: g.coordinates.map((poly) => poly.map((ring) => ring.map((p) => p.slice(0, 2)))),
    },
  }))
  await importEvidence(db, 'SurveyRoof', targets)
  const matches = await proposals(db, 'Building', 'SurveyRoof', sources.length)
  const rows = evaluate(db, 'height', sources, targets, matches)
  const hotel = {
    id: '0f279750-7b15-42f8-9975-c73af3c64d87',
    target: 'BATIMENT0000000328055978',
    field: 'height',
    value: 13.6,
    sourceRelease: outlines,
    targetRelease: roofs,
    resolveConflict: true,
    method: 'Reviewed Les Chamois · use the measured height of the rendered IGN footprint',
  }
  const reviewed = decisions(rows, releases, withCorrections([hotel]))
  const layer = await reviewLayer(db, 'Building', 'SurveyRoof', rows, reviewed, releases)
  JSONfile('roofs-review.geojson', { ...layer, releases })
  const missing = rows.filter((r) => !(r.original > 0))
  console.log({
    roof: totals(rows),
    missing: totals(missing),
    proposalsWithHeight: missing.filter((r) => r.outcome === 'unique' && r.candidates[0].value > 0).length,
    accepted: reviewed.length,
  })
}
try {
  await roads()
  await buildings()
} finally {
  db.close()
}
