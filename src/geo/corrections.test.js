import test from 'node:test'
import assert from 'node:assert/strict'
import init from '@relate/relate-wasm'
import { readFileSync } from 'node:fs'
import { rangeEdit, buildingEdit, corrected, rebaseEdits } from './corrections.js'
import { courseFacts, reverseFacts, validateFacts } from '../graph/facts.js'
import { openStage } from '../graph/stage.js'
import { reverseSurfaces } from '../graph/course.js'
import { gameplay } from '../graph/revision.js'
import { courseGeo, Road } from '../drive.js'
import { trackRows } from './occupancy.js'
import { compileMaterials, materials } from '../materials.js'
await init({
  module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})
function fixture(repeat = false) {
  const points = Array.from({ length: 21 }, (_, i) => ({ x: (i <= 10 ? i : 20 - i) * 10, y: 0, z: 0 }))
  const frozen = { points, lon: 0, lat: 0, alt: 0, sx: 111320, sz: 111132 }
  const linear = {
    version: 1,
    unit: 'm',
    crs: 'OGC:CRS84',
    frame: [0, 0, 0, 111320, 111132],
    anchors: [
      [0, 0],
      [100, 100],
      [200, 200],
    ],
    visits: [0, 1].map((i) => ({
      visit: i,
      first: i,
      last: i + 1,
      link: repeat ? 0 : i,
      way: repeat ? 70 : 70 + i,
      sourceKey: 'osm/way/' + (repeat ? 70 : 70 + i),
      from: i,
      to: 1 - i,
      start: i * 0.5,
      end: (i + 1) * 0.5,
      planarStart: 100 * i,
      planarEnd: 100 * (i + 1),
      surface: 'asphalt',
    })),
  }
  const { rows, spans } = compileMaterials(linear)
  const c = {
    id: 'practice',
    name: 'test',
    surface: 'asphalt',
    surfaceSpans: spans,
    frozen,
    length: 200,
    match: { surfaces: { asphalt: 1 }, inferred: 0 },
  }
  c.facts = courseFacts({ ...c, linear, materialRows: rows }, frozen)
  return c
}
const edit = (course, all = false) =>
  rangeEdit(course, { kind: 'surface', value: 'gravel', start: 20, end: 60, all })
const reverse = (c) => ({ ...c, facts: reverseFacts(c.facts), surfaceSpans: reverseSurfaces(c.surfaceSpans) })
function road(c) {
  const graph = openStage({ ...c, points: courseGeo(c).points })
  try {
    return new Road(graph, c.surface)
  } finally {
    graph.close()
  }
}

test('40 m changes one visit in grip, track rows and evidence, undo and reverse use original boundaries', async () => {
  const c = fixture(true)
  const copy = structuredClone(c)
  const result = await corrected(c, [edit(c)])
  const r = road(result)
  assert.deepEqual(
    [19.9, 20, 59.9, 60, 140.1].map((s) => r.surfaceAt(s)),
    ['asphalt', 'gravel', 'gravel', 'asphalt', 'asphalt'],
  )
  assert.equal(materials[r.at(30).surface].grip[0], 0.78)
  assert.ok(trackRows(r).some((p) => p.surface === 'gravel'))
  assert.equal(r.geography.coverage.edited, 40)
  assert.notDeepEqual(gameplay(c), gameplay(result))
  const back = reverse(result)
  assert.equal(road(back).surfaceAt(150), 'gravel')
  assert.equal(road(back).surfaceAt(30), 'asphalt')
  const physical = await corrected(c, [edit(c, true)])
  assert.equal(road(physical).surfaceAt(150), 'gravel')
  const undo = await corrected(result, [])
  assert.deepEqual(undo.facts.sections, c.facts.sections)
  assert.deepEqual(undo.facts.surfaces, c.facts.surfaces)
  assert.deepEqual(gameplay(undo), gameplay(c))
  assert.deepEqual(c, copy)
  const right = await corrected(reverse(c), [edit(reverse(c))])
  assert.equal(road(right).surfaceAt(40), 'gravel')
  assert.equal(road(reverse(right)).surfaceAt(160), 'gravel')
})

test('refresh samples the interior of short edits even when both endpoints still agree', async () => {
  function bend(z) {
    const course = fixture()
    // Two 5 m legs preserve the original 10 m interval and all later stations.
    course.frozen.points[0].x = 2
    course.frozen.points.splice(1, 0, { x: 6, y: 0, z })
    return course
  }
  const original = bend(3)
  const surface = rangeEdit(original, { kind: 'surface', value: 'gravel', start: 0, end: 10 })
  const saved = await corrected(original, [surface])
  assert.deepEqual(rebaseEdits(saved, bend(3)), [surface])
  assert.throws(() => rebaseEdits(saved, bend(-3)), /Review/)
})

test('overlapping edits are bounded and recompiled, locks and ambiguous splits fail closed', async () => {
  const c = fixture()
  const width = rangeEdit(c, { kind: 'width', start: 30, end: 90, value: 5.1 })
  const lock = rangeEdit(c, { kind: 'lock', start: 20, end: 60 })
  const result = await corrected(c, [edit(c), width, lock])
  assert.ok(Math.abs(road(result).at(55).left - 2.55) < 0.001)
  assert.throws(() => rangeEdit(c, { ...width, start: 20, end: 60, value: 1.5 }))
  assert.throws(() => rangeEdit(c, { ...width, start: 60, end: 50 }))
  assert.throws(() => rangeEdit(c, { kind: 'surface', value: 'ice', start: 0, end: 2 }))
  const target = fixture()
  const transfer = rebaseEdits(result, target)
  assert.equal(road(await corrected(target, transfer)).surfaceAt(35), 'gravel')
  assert.throws(() => rebaseEdits(result, fixture(true)), /Review/)
  const partial = fixture(true)
  partial.facts.linear.visits[1].to = 0.4
  assert.throws(() => rebaseEdits(result, partial), /Review/)
  const drift = fixture()
  drift.frozen.points[4].z += 4
  assert.throws(() => rebaseEdits(result, drift), /Review/)
  const lockDrift = fixture()
  lockDrift.frozen.lon += 0.00001
  assert.throws(() => rebaseEdits(result, lockDrift), /Review/)
  assert.doesNotThrow(() => rebaseEdits({ ...result, corrections: { edits: [edit(c)] } }, lockDrift))
  target.facts.linear.visits[0].to = 0.45
  assert.throws(() => rebaseEdits(result, target), /Review/)
  target.facts.linear.visits[0].to = 1
  target.facts.linear.visits[0].surface = 'dirt'
  assert.throws(() => rebaseEdits(result, target), /Review/)
  await assert.rejects(corrected(result, [], AbortSignal.abort()), /abort/i)
  validateFacts(result.facts, result.id, result.length, result.surfaceSpans)
})
test('a moved footprint invalidates old visibility and proximity while preserving gameplay inputs and the saved building', async () => {
  const c = fixture()
  c.facts.buildings = [
    {
      id: 'hut',
      ring: [
        [0, 0],
        [0.0001, 0],
        [0, 0.0001],
      ],
      near: [1],
      distances: [15],
      height: 4,
    },
  ]
  c.facts.views = [{ building: 'hut' }]
  c.facts.stations = [{ building: 'hut', at: 0.4 }]
  const before = structuredClone(c)
  const move = buildingEdit(c, 'hut', 3, 0, false)
  assert.throws(() => buildingEdit(c, 'hut', 15, 3, false))
  const result = await corrected(c, [move], undefined, async (g, s, rows) =>
    rows.map((b) => ({ ...b, near: [2], distances: [12] })),
  )
  assert.deepEqual(result.facts.buildings[0].near, [2])
  assert.deepEqual(result.facts.views, [])
  assert.deepEqual(result.facts.stations, [])
  assert.deepEqual(gameplay(result), gameplay(c))
  assert.deepEqual(c, before)
  const next = structuredClone(c)
  next.facts.buildings[0].ring[0][0] += 0.001
  assert.throws(() => rebaseEdits(result, next), /Review/)
  await assert.rejects(
    corrected(c, [move], undefined, async () => {
      throw Error('worker')
    }),
    /worker/,
  )
  assert.deepEqual(c, before)
  const hidden = await corrected(result, [buildingEdit(result, 'hut', 0, 0, true)])
  assert.deepEqual(hidden.facts.buildings, [])
  assert.deepEqual((await corrected(hidden, [])).facts.views, c.facts.views)
})
