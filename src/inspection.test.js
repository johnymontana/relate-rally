import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { Road, courseGeo } from './drive.js'
import { inspectAt, mapVisits } from './inspection.js'
import { courseFacts, reverseFacts } from './graph/facts.js'
import { openStage } from './graph/stage.js'
import { reverseSurfaces } from './graph/course.js'
import { lineReference } from './geo/encounters.js'

await init({
  module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})

test('a map pick preserves a return visit and the profile uses cumulative metres including grade', () => {
  const samples = [
    { x: 0, z: 0, d: 0 },
    { x: 30, z: 0, d: 50 },
    { x: 60, z: 0, d: 80 },
    { x: 60, z: -20, d: 100 },
    { x: 30, z: 0, d: 140 },
    { x: 0, z: -20, d: 180 },
  ]
  assert.deepEqual(mapVisits(samples, 30, 0, 5, 145), [140, 50])
  assert.deepEqual(mapVisits(samples, 30, 0, 5, 52), [50, 140])
  assert.deepEqual(mapVisits(samples, 15, 0, 1, 0), [25])
  assert.deepEqual(mapVisits(samples, 70, 10, 1, 0), [])
  const line = lineReference({ points: samples.slice(0, 3).map((p, i) => ({ ...p, y: i ? 40 : 0 })) })
  assert.equal(line.at(15, 0) * line.length, 25)
  assert.equal(line.at(45, 1) * line.length, 65)
})

test('a tap inside a smooth bend selects the nearest metre once', () => {
  const samples = Array.from({ length: 64 }, (_, i) => {
    const angle = (i * Math.PI) / 63
    return { x: 20 * Math.cos(angle), z: 20 * Math.sin(angle), d: 20 * angle }
  })
  const visits = mapVisits(samples, 0, 1, 25, 0)
  assert.equal(visits.length, 1)
  assert.ok(Math.abs(visits[0] - 10 * Math.PI) < 1e-7)
})

test('inspection agrees with race geometry on a steep surface and taper boundary, even after reversing', (t) => {
  const course = {
    id: 'steep',
    name: 'Steep',
    surface: 'gravel',
    length: 300,
    route: [
      [7, 44, 1500],
      [7.001, 44, 1514],
      [7.002, 44.001, 1535],
      [7.003, 44.001, 1535],
    ],
    surfaceSpans: [
      { surface: 'asphalt', end: 0.5 },
      { surface: 'gravel', end: 1 },
    ],
    ways: [
      { id: 2, inferred: false, end: 150 },
      { id: 3, inferred: true, end: 300 },
    ],
  }
  const geo = courseGeo(course)
  const pilot = {
    sections: [
      { start: 0, end: 0.5, way: 2, width: 5, cover: 'unknown' },
      { start: 0.5, end: 1, way: 3, width: null, cover: 'unknown' },
    ],
  }
  const facts = courseFacts(course, geo, pilot)
  const graph = openStage({ ...course, facts, points: geo.points })
  t.after(graph.close)
  const road = new Road(graph, course.surface)
  const profile = { road, calls: graph.calls, facts }
  const m = road.length / 2
  for (const position of [0, m - 0.01, m, m + 0.01, road.length]) {
    const selected = inspectAt(profile, position)
    assert.equal(selected.material.surface, road.surfaceAt(position))
    assert.equal(selected.p.width, road.widthAt(position))
    assert.equal(selected.section.seq, position >= m ? 1 : 0)
  }
  const before = inspectAt(profile, m)
  assert.equal(before.p.surface, 'gravel')
  assert.equal(before.material.evidence, 'inferred')
  assert.ok(before.grade > 1)
  const back = {
    ...course,
    facts: reverseFacts(facts),
    route: course.route.toReversed(),
    surfaceSpans: reverseSurfaces(course.surfaceSpans),
  }
  const flipped = openStage({ ...back, points: courseGeo(back).points })
  t.after(flipped.close)
  const reversed = new Road(flipped, course.surface)
  for (let d = 0; d < road.length; d += 2.31) {
    const a = road.at(d),
      b = reversed.at(road.length - d)
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 0.001)
    assert.ok(Math.abs(a.width - b.width) < 0.001)
  }
  const practice = courseFacts({ ...course, fictional: true }, geo)
  assert.ok(practice.surfaces.every((s) => s.evidence === 'practice'))
  assert.ok(practice.sections.every((s) => s.width === null && s.cover === 'unknown'))
})
