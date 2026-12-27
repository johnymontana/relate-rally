import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { captureLine, seal, verify, comparisonKey, setupKey, digest } from './revision.js'
import { courseGeo, Road, Drive } from '../drive.js'
import { openStage } from './stage.js'
import { courseFacts, reverseFacts } from './facts.js'
import { record } from './storage.js'
import { measure } from './course.js'

await init({
  module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})
function fixture() {
  const course = {
    id: 'offline',
    name: 'Offline',
    route: [
      [7, 45, 0],
      [7, 45.0015, 0],
      [7, 45.003, 0],
    ],
    surface: 'asphalt',
    terrain: { source: 'Survey' },
    surfaceSpans: [{ surface: 'asphalt', end: 1 }],
    roadDate: '2026-12-01',
  }
  const geo = courseGeo(course)
  course.length = measure(geo.points).at(-1).meters
  course.facts = courseFacts(course, geo)
  return course
}

test('gameplay revisions ignore scenery and equivalent section splits but isolate handling edits', async () => {
  const course = fixture()
  course.frozen = await captureLine(course)
  const first = await seal(course, { image: 'one' })
  const other = structuredClone(course)
  other.name = 'A new name'
  const s = other.facts.sections.shift()
  other.facts.sections.unshift({ ...s, end: s.end / 2 }, { ...s, start: s.end / 2 })
  const second = await seal(other, { image: 'two' })
  assert.equal(first.physics, second.physics)
  assert.notEqual(first.appearance, second.appearance)
  for (const change of [
    (c) => (c.facts.sections[0].width = 4),
    (c) => (c.facts.sections[0].bank = 0.02),
    (c) => (c.frozen.points[1].x += 0.01),
    (c) => (c.surfaceSpans[0].surface = 'gravel'),
    (c) => (c.grip = 0.7),
    (c) => (c.barriers = [{ start: 2, end: 100 }]),
    (c) => (c.geometryAssists = { widen: 1 }),
    (c) => (c.facts.reversed = true),
    (c) => (c.handlingVersion = 2),
  ]) {
    const draft = structuredClone(course)
    change(draft)
    assert.notEqual((await seal(draft, { image: 'one' })).physics, first.physics)
  }
  const saved = structuredClone({ ...course, manifest: first })
  await verify(saved)
  saved.facts.ledger.records[0].method = 'changed'
  await assert.rejects(verify(saved), /Damaged/)
  assert.notEqual(await digest([1], 'local'), await digest([2], 'local'))
})

test('replay to the finish uses captured samples, credits and the matching history in both directions', async (t) => {
  const course = fixture()
  const frozen = await captureLine(course)
  for (const reversed of [false, true]) {
    const draft = {
      ...course,
      frozen,
      route: reversed ? course.route.toReversed() : course.route,
      facts: reversed ? reverseFacts(course.facts) : course.facts,
    }
    const manifest = await seal(draft, {})
    const saved = structuredClone({ ...draft, manifest })
    await verify(saved)
    const geo = courseGeo(saved)
    assert.deepEqual(geo.points, reversed ? frozen.points.toReversed() : frozen.points)
    const input = { ...saved, points: geo.points }
    const id = comparisonKey(input.id, manifest)
    const g = openStage(input, await record(id))
    t.after(g.close)
    assert.equal(g.best, null)
    const car = new Drive(new Road(g, input.surface))
    let tick = 0
    const splits = []
    while (car.s < g.length && tick++ < 120 * 90) {
      car.step({ gas: 1 }, 1 / 120)
      if (car.s >= g.splits[splits.length]) splits.push(tick / 120)
    }
    assert.equal(car.s, g.length)
    assert.equal(splits.length, 2)
    assert.ok(await g.finish(tick / 120, splits))
    const replay = openStage(input, await record(id))
    t.after(replay.close)
    assert.equal(replay.best, tick / 120)
    assert.deepEqual(replay.bestSplits, splits)
    assert.deepEqual(replay.geographic.provenance(55, 'grade'), g.geographic.provenance(55, 'grade'))
    assert.deepEqual(saved.facts.ledger, course.facts.ledger)
  }
  assert.equal(await record(course.id), undefined)
})

test('runtime handling isolates records and splits on both presets and frozen courses', async (t) => {
  const legacy = { livery: 0, assist: 'light', abs: true, tc: false, counter: false, manual: false }
  const v2 = { ...legacy, handlingV2: true, privateData: 'excluded' }
  for (const manifest of [undefined, { physics: 'road-1' }]) {
    const data = { ...fixture(), id: 'records-' + !!manifest, manifest }
    delete data.facts
    data.points = courseGeo(data).points
    const firstKey = comparisonKey(data.id, manifest)
    const secondKey = comparisonKey(data.id, manifest, v2)
    assert.equal(secondKey, firstKey + '@handling-2')
    const first = openStage(data, null, legacy)
    t.after(first.close)
    assert.equal(await first.finish(34, [12, 23]), true)
    const old = await record(firstKey)
    const second = openStage(data, old, v2)
    t.after(second.close)
    assert.equal(second.best, null)
    assert.equal(second.bestSplits, null)
    assert.equal(await second.finish(29, [10, 21]), true)
    assert.equal(second.bestSetup.ruleset, 2)
    assert.equal('privateData' in second.bestSetup, false)
    const otherCar = { ...v2, livery: 3, abs: false }
    assert.equal(await second.finish(30, [10, 23], { settings: otherCar }), false)
    assert.equal(second.bestSetup.livery, 0)
    assert.equal(await second.finish(24, [8, 16], { settings: otherCar, mixed: true }), true)
    assert.equal(second.bestSetup.mixed, true)
    await assert.rejects(second.finish(16, [6, 10], { settings: legacy }), /Handling changed/)
    const latest = await record(secondKey)
    assert.equal(latest.bySetup[setupKey(v2)], 29)
    assert.equal(latest.bySetup[setupKey(otherCar)], 30)
    assert.deepEqual(await record(firstKey), old)
    const replay = openStage(data, latest, v2)
    t.after(replay.close)
    assert.equal(replay.best, 24)
    assert.deepEqual(replay.bestSplits, [8, 16])
    assert.equal(replay.bestSetup.mixed, true)
  }
})
