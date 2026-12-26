import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openSpatial } from '@johnymontana/spatially-relate'
import { decisions, evaluate, importEvidence, proposals, reviewLayer } from './correspondence.js'

async function dataset(t, field, sources, targets) {
  const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
  const db = await openSpatial({
    relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
    spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
    ontology: false,
  })
  t.after(() => db.close())
  await importEvidence(db, 'Control', sources)
  await importEvidence(db, 'Survey', targets)
  const matches = await proposals(db, 'Control', 'Survey', sources.length)
  const rows = evaluate(db, field, sources, targets, matches)
  return { db, rows }
}
const releases = { source: 'pack1', target: 'survey1' }
const road = (id, y, level = 0, reverse = false) => {
  const coordinates = [
    [7, y + 44],
    [7.001, y + 44],
  ]
  return {
    id,
    level,
    value: id === 'road' ? undefined : 5.5,
    span: [0.3, 0.6],
    geometry: { type: 'LineString', coordinates: reverse ? coordinates.reverse() : coordinates },
  }
}
const roof = (id, left, right) => ({
  id,
  value: 12,
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [left, 44],
        [right, 44],
        [right, 44.0001],
        [left, 44.0001],
        [left, 44],
      ],
    ],
  },
})
const review = {
  field: 'width',
  target: 'reverse',
  id: 'road',
  sourceRelease: 'pack1',
  targetRelease: 'survey1',
  method: 'Reviewed span',
  span: [0.3, 0.6],
  value: 5.5,
}

test('reversed road retains a reviewed fraction with graph evidence and release-specific expiry', async (t) => {
  const { db, rows } = await dataset(
    t,
    'width',
    [road('road', 0)],
    [road('reverse', 0.00001, 0, true), road('bridge', 0, 1)],
  )
  assert.equal(rows[0].outcome, 'unique')
  assert.equal(rows[0].candidates[0].aligned.direction, -1)
  assert.ok(!rows[0].candidates[1].eligible)
  const accepted = decisions(rows, releases, [review])
  assert.deepEqual(accepted[0].span, [0.3, 0.6])
  assert.deepEqual(decisions(rows, { ...releases, target: 'survey2' }, [review]), [])
  assert.deepEqual(decisions(rows, { ...releases, source: 'pack2' }, [review]), [])
  assert.deepEqual(decisions(rows, releases, [{ ...review, span: [0, 1] }]), [])
  assert.deepEqual(decisions(rows, releases, [review, review]), [])
  const layer = await reviewLayer(db, 'Control', 'Survey', rows, accepted, releases)
  assert.equal(layer.features[0].properties.accepted.value, 5.5)
  const { rows: edges } = await db.query(
    'MATCH (a:Control)-[r:GEO_ASSERTION]->(s:Survey) WHERE r.predicate="WIDTH_FROM" RETURN a.key AS a, s.key AS b',
  )
  assert.deepEqual(edges, [{ a: 'road', b: 'reverse' }])
})
test('parallel alignments remain ambiguous in either input order, folded progress is rejected', async (t) => {
  const targets = [road('lower', -0.00001), road('upper', 0.00001)]
  const a = await dataset(t, 'width', [road('road', 0)], targets)
  const b = await dataset(t, 'width', [road('road', 0)], targets.toReversed())
  assert.deepEqual(a.rows, b.rows)
  assert.equal(a.rows[0].outcome, 'ambiguous')
  assert.deepEqual(decisions(a.rows, releases, []), [])
  const folded = road('hairpin', 0)
  folded.geometry.coordinates.push([7.001, 44.00001], [7, 44.00001])
  const c = await dataset(t, 'width', [road('road', 0)], [folded])
  assert.equal(c.rows[0].outcome, 'rejected')
})
test('touching roofs, split wings, duplicate transfers and conflicting roof heights', async (t) => {
  const west = roof('west', 7, 7.0001),
    east = roof('east', 7.0001, 7.0002),
    both = roof('both', 7, 7.0002)
  const { rows } = await dataset(t, 'height', [west, east], [both])
  assert.deepEqual(
    rows.map((r) => r.outcome),
    ['ambiguous', 'ambiguous'],
  )
  const a = await dataset(t, 'height', [both], [west, east])
  assert.equal(a.rows[0].outcome, 'ambiguous')
  const b = await dataset(t, 'height', [west], [east])
  assert.ok(!b.rows[0].candidates.some((c) => c.eligible))
  const observed = { ...west, id: 'survey', value: 10 }
  const c = await dataset(t, 'height', [west], [observed])
  const decision = {
    field: 'height',
    target: 'survey',
    id: 'west',
    sourceRelease: 'pack1',
    targetRelease: 'survey1',
    value: 10,
    method: 'Reviewed height',
  }
  assert.deepEqual(decisions(c.rows, releases, [decision]), [])
  const resolved = { ...decision, resolveConflict: true }
  assert.equal(decisions(c.rows, releases, [resolved])[0].original, 12)
  assert.deepEqual(
    decisions([...c.rows, { ...c.rows[0], id: 'copy' }], releases, [resolved, { ...resolved, id: 'copy' }]),
    [],
  )
})
test('partial or repeating pages cannot publish a review', async () => {
  const page = {
    status: 'window',
    details: { matches: [{ source: { key: 'a' }, candidates: [] }] },
    nextOffset: 1,
  }
  await assert.rejects(proposals({ run: async () => page }, 'a', 'b', 2), /Repeated/)
  await assert.rejects(
    proposals({ run: async () => ({ ...page, status: 'complete', nextOffset: null }) }, 'a', 'b', 2),
    /Incomplete/,
  )
})

test('width evidence is clipped to visited fractions and disappears across gaps, overrides and obsolete releases', async () => {
  const { widthSupport, surveyLinks, supportText } = await import('./support.js')
  const { summit } = await import('./summit-data.js')
  const data = summit.support
  const span = data.spans[0],
    way = span.way
  const course = {
    pack: {},
    roadDate: data.roadDate,
    linear: { visits: [{ way, from: span.end, to: span.start }] },
  }
  const mapped = widthSupport(course, summit)
  assert.deepEqual(mapped.spans, [span])
  assert.equal(widthSupport({ ...course, roadDate: 'older' }, summit), undefined)
  assert.equal(widthSupport(course, { ...summit, sourceDate: 'new' }), undefined)
  const section = { seq: 1, way, width: 5.5, sourceStart: span.start + 0.001, sourceEnd: span.end + 0.01 }
  const links = surveyLinks([section], mapped)
  assert.deepEqual(
    links,
    surveyLinks([{ ...section, sourceStart: section.sourceEnd, sourceEnd: section.sourceStart }], mapped),
  )
  assert.equal(links[0].low, section.sourceStart)
  assert.equal(links[0].high, span.end)
  assert.ok(supportText(links, 1, span.start + 0.01).includes(span.id))
  assert.equal(supportText(links, 1, span.end + 0.001), '')
  assert.equal(supportText(links, 0, span.start + 0.01), '')
  assert.deepEqual(surveyLinks([{ ...section, widthEvidence: 'edit' }], mapped), [])
  assert.deepEqual(surveyLinks([section], null), [])
})
