import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { classifySurface, materials, compileMaterials } from './materials.js'
import { calibrate } from './geo/references.js'
import { courseGeo, Drive, Road } from './drive.js'
import { courseFacts, reverseFacts } from './graph/facts.js'
import { reverseSurfaces } from './graph/course.js'
import { openStage } from './graph/stage.js'
import { inspectAt } from './inspection.js'
import { materialCoverage } from './graph/geography.js'

await init({
  module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})
const close = (a, b) => assert.ok(Math.abs(a - b) < 0.00001, a + ' vs ' + b)
function stage(tag, claims = []) {
  const base = classifySurface({ highway: 'secondary', surface: tag })
  const course = {
    id: 'road',
    name: 'Road',
    surface: base.surface,
    length: 500,
    route: [
      [0, 0, 0],
      [250 / 111320, 0, 30],
      [500 / 111320, 0, 30],
    ],
    visits: [
      {
        ...base,
        first: 0,
        last: 2,
        link: 0,
        way: 90,
        planarStart: 0,
        planarEnd: 500,
        from: 0.85,
        to: 0.15,
        inferred: base.inferredSurface,
      },
    ],
    surfaceClaims: claims,
  }
  const geo = courseGeo(course)
  calibrate(course, geo)
  const facts = courseFacts(course, geo)
  return { ...course, facts, points: geo.points }
}

test('a present but unknown tag never certifies the playable asphalt fallback', (t) => {
  for (const [tag, evidence] of [
    ['experimental', 'unsupported'],
    [undefined, 'inferred'],
    ['asphalt', 'mapped'],
  ]) {
    const c = stage(tag)
    const g = openStage(c)
    t.after(g.close)
    assert.equal(g.geographic.provenance(0, 'surface')[0].observation, evidence)
    assert.equal(c.facts.linear.visits[0].rawSurface, tag ?? '')
    const { coverage } = g.geography
    close(coverage.mapped, tag === 'asphalt' ? g.length : 0)
    close(
      Object.values(coverage).reduce((n, m) => n + m, 0),
      g.length,
    )
    if (tag === 'experimental') {
      assert.equal(c.facts.ledger.records.find((r) => r.field === 'Surface').confidence, 'unknown')
      close(coverage.unknown, g.length)
    }
  }
  const track = classifySurface({ surface: 'unknown', highway: 'track', tracktype: 'grade4' })
  assert.equal(track.surface, 'dirt')
  assert.equal(track.surfaceClass, 'unknown')
  assert.equal(track.tracktype, 'grade4')
  assert.equal(classifySurface({ surface: 'fine_gravel' }).surfaceClass, 'unpaved')
  assert.equal(classifySurface({ surface: 'concrete' }).surfaceClass, 'paved')
})

const patch = {
  provider: 'Overture',
  release: 'fixture',
  id: 'patch',
  quality: 'imported',
  surface: 'gravel',
  method: 'RoadIntervals roadSurface',
  visit: 0,
  local: [0.55, 0.5505],
}

test('winter conditions cannot become permanent mapped surfaces through tags or claims', () => {
  for (const surface of ['snow', 'ice']) {
    assert.equal(classifySurface({ surface }).surfaceEvidence, 'unsupported')
    assert.throws(() => stage('asphalt', [{ ...patch, surface }]), /Invalid surface claim/)
  }
})

test('a 25 cm imported material patch changes the inspector, tyres and dust at the same edges after reload and reverse', (t) => {
  const c = stage('asphalt', [patch])
  for (const reverse of [false, true]) {
    const data = reverse
      ? {
          ...c,
          points: c.points.toReversed(),
          facts: reverseFacts(c.facts),
          surfaceSpans: reverseSurfaces(c.surfaceSpans),
        }
      : c
    const g = openStage(JSON.parse(JSON.stringify(data)))
    t.after(g.close)
    const road = new Road(g, 'asphalt')
    const [a, b] = road.surfaceSpans.map((s) => s.end * g.length)
    assert.ok(b - a > 0.23 && b - a < 0.27)
    const car = new Drive(road)
    for (const [m, surface] of [
      [a - 0.001, 'asphalt'],
      [a, 'gravel'],
      [b, 'asphalt'],
      [g.length, 'asphalt'],
      [a, 'gravel'],
    ]) {
      car.s = m
      const p = inspectAt({ road, calls: g.calls, facts: data.facts }, m)
      assert.equal(p.material.surface, surface)
      assert.equal(p.p.surface, surface)
      assert.equal(materials[p.p.surface].loose, surface === 'gravel')
      assert.equal(g.geographic.provenance(m, 'surface')[0].value, surface)
      close(materials[road.surfaceAt(car.s)].grip[0], surface === 'gravel' ? 0.78 : 1.15)
    }
    car.reset()
    assert.equal(road.surfaceAt(car.s), 'asphalt')
  }
})

test('overlapping surveys flag conflicts and edits explicitly resolve only the covered metres', (t) => {
  const a = { ...patch, id: 'a', quality: 'reviewed', local: [0.1, 0.8] },
    b = { ...a, id: 'b', surface: 'dirt', local: [0.3, 0.6] }
  const edit = { ...b, id: 'user', provider: 'player', quality: 'edited', local: [0.4, 0.5] }
  const c = stage('asphalt', [a, b, edit])
  const g = openStage(c)
  t.after(g.close)
  assert.deepEqual(c.materialRows, compileMaterials(c.linear, c.surfaceClaims.toReversed()).rows)
  const { coverage } = g.geography
  assert.ok(coverage.edited > 0 && coverage.unknown > coverage.edited)
  close(coverage.mapped + coverage.edited + coverage.unknown, g.length)
  close(
    materialCoverage([...g.geography.surfaces, ...g.geography.surfaces], c.facts.observations).edited,
    coverage.edited,
  )
  const row = c.materialRows.find((r) => r.evidence === 'conflict')
  assert.deepEqual(row.claims, ['material/a', 'material/b'])
  assert.equal(row.surface, 'asphalt')
  const evidence = g.geographic.provenance(g.length * 0.45, 'surface')[0]
  assert.equal(evidence.confidence, 'edited')
  assert.equal(evidence.value, 'dirt')
  assert.throws(() => stage('asphalt', [{ ...a, local: [0.8, 0.7] }]), /Invalid local/)
  assert.throws(() => stage('asphalt', [a, a]), /Invalid surface/)
})

test('a claim on a second visit keeps exact driven fractions, priority and competing evidence', () => {
  const linear = {
    anchors: [[0, 0], [3400, 3482.183]],
    visits: [
      { visit: 0, way: 42, start: 0, end: 0.31, surface: 'asphalt' },
      { visit: 1, way: 42, start: 0.31, end: 1, surface: 'asphalt', inferred: true },
    ],
  }
  const imported = { ...patch, visit: 1, start: 0.76249, end: 0.9283 }
  const survey = { ...imported, id: 'survey', quality: 'reviewed', surface: 'dirt', end: 0.8314 }
  const { rows, spans } = compileMaterials(linear, [imported, survey])
  assert.deepEqual(rows.map((r) => r.evidence), ['mapped', 'inferred', 'material/survey', 'material/patch', 'inferred'])
  assert.deepEqual(rows[2].claims, ['material/survey', 'material/patch'])
  assert.deepEqual(spans, [
    { surface: 'asphalt', end: imported.start },
    { surface: 'dirt', end: survey.end },
    { surface: 'gravel', end: imported.end },
    { surface: 'asphalt', end: 1 },
  ])
  const practice = compileMaterials(linear, [imported, survey], true)
  assert.ok(practice.rows.every((r) => r.evidence === 'practice'))
  assert.deepEqual(practice.spans, [{ surface: 'asphalt', end: 1 }])
})

test('fixed-step braking and cornering are repeatable across rendering configurations and presets', (t) => {
  const outcomes = new Set()
  for (const tag of ['asphalt', 'gravel', 'dirt']) {
    const data = stage(tag)
    const simulate = (course, quality) => {
      const graph = openStage(course)
      t.after(graph.close)
      const car = new Drive(new Road(graph, course.surface))
      car.u = 24
      for (let i = 0; i < 150; i++) car.step({ side: 0.15, brake: 0.75 }, 1 / 120, { quality })
      return [car.s, car.d, car.u, car.yaw]
    }
    const result = simulate(data, 'low')
    assert.deepEqual(result, simulate(structuredClone(data), 'high'))
    assert.ok(result.every(Number.isFinite))
    outcomes.add(result[2])
  }
  assert.equal(outcomes.size, 3)
})
