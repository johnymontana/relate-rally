import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openSpatial } from '@johnymontana/spatially-relate'
import { Scene } from 'three'
import { Drive, Road } from '../drive.js'
import { summitScene } from '../summit.js'
import { encounters } from '../geo/encounters.js'
import { joinFootprints, sectionLines } from '../geo/footprints.js'
import { openStage } from './stage.js'
import { saveCourse } from './storage.js'
import { courseFacts, reverseFacts } from './facts.js'
import { reverseSurfaces } from './course.js'

const bytes = (spec) => readFileSync(new URL(import.meta.resolve(spec)))
const store = await openSpatial({
  relateWasm: bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: bytes('@johnymontana/spatially-relate/spatial.wasm'),
  ontology: false,
})
const points = Array.from({ length: 13 }, (_, i) => ({ x: 10 * i, y: 0, z: 0 }))
const geo = { points, alt: 100 }
const course = {
  id: 'fixture',
  name: 'River trail',
  length: 120,
  points,
  surface: 'asphalt',
  surfaceSpans: [
    { surface: 'asphalt', end: 0.5 },
    { surface: 'gravel', end: 1 },
  ],
  ways: [
    { id: 41, end: 60, inferred: false },
    { id: 42, end: 120, inferred: true },
  ],
}
const surveyed = { source: 'field', method: 'Site survey', startM: 43, endM: 55 }
const layers = [
  {
    id: 'wood',
    kind: 'forest',
    evidence: 'forest',
    minimumHeight: 8,
    geom: 'POLYGON((10 -1,80 -1,80 1,10 1,10 -1))',
  },
  {
    id: 'grove',
    kind: 'forest',
    evidence: 'forest',
    minimumHeight: 5,
    geom: 'POLYGON((60 -2,90 -2,90 2,60 2,60 -2))',
  },
  {
    id: 'creek',
    kind: 'water',
    bridge: 'deck',
    evidence: 'survey',
    geom: 'LINESTRING(49 -2,49 2)',
    assertions: [
      { ...surveyed, id: 'a', subject: 'road', structure: 'bridge', elevation: { datum: 'D', metres: 100 } },
      { ...surveyed, id: 'b', subject: 'creek', context: 'water', elevation: { datum: 'D', metres: 94 } },
    ],
  },
]
const spatial = encounters(store, geo, [], layers)
await store.close()
const pilot = {
  sourceDate: '2026-12-24',
  spatial,
  sections: [0, 1, 2].map((i) => ({
    start: i / 3,
    end: (i + 1) / 3,
    width: i === 0 ? 5 : null,
    cover: 'unknown',
    way: i + 1,
  })),
  buildings: [
    {
      id: 'lodge',
      height: 9,
      ring: [
        [7, 44],
        [7.001, 44],
        [7, 44.001],
      ],
      near: [1, 2],
      distances: [17, 10],
      places: [
        { id: 'hotel', category: 'hotel', name: 'Lodge' },
        { id: 'bar', category: 'bar', name: 'Cafe' },
      ],
    },
  ],
}
const facts = courseFacts(course, geo, pilot)
facts.sources.push({ id: 'field', name: 'Survey', release: 'test', date: '2026-01-01' })
facts.observations.push({ id: 'survey', method: 'Site survey', confidence: 'confirmed', source: 'field' })
facts.parts.push({ id: 'wing', building: 'lodge', evidence: 'survey' })
facts.views.push(
  { building: 'lodge', direction: 1, start: 0.5, end: 0.6, evidence: 'survey' },
  { building: 'lodge', direction: -1, start: 0.8, end: 0.9, evidence: 'survey' },
)

function open(t, value) {
  const g = openStage(value)
  t.after(g.close)
  return g
}

test('the worker joins two points inside a single footprint and projects them independently', async () => {
  const local = { ...geo, lon: 7, lat: 44, sx: 80000, sz: 111132 }
  const building = structuredClone(pilot.buildings[0])
  building.places[0].point = [7.00025, 44.0001]
  building.places[1].point = [7.000625, 44.0001]
  const result = await joinFootprints(
    sectionLines(local, pilot.sections),
    [building],
    {
      relateWasm: bytes('@relate/relate-wasm/relate_bg.wasm'),
      localWasm: bytes('@johnymontana/spatially-relate/local.wasm'),
      spatialWasm: bytes('@johnymontana/spatially-relate/spatial.wasm'),
    },
    local,
  )
  assert.deepEqual(
    result.stations.map((s) => [s.building, s.place, Math.round(s.at * course.length)]),
    [
      ['lodge', 'hotel', 20],
      ['lodge', 'bar', 50],
    ],
  )
  assert.deepEqual(result.rows.map((r) => r.section).sort(), ['0', '1', '2'])
})

test('Relate joins physical entities once, orders visits and traces surface transitions and forest overlap', async (t) => {
  const g = open(t, { ...course, facts })
  const q = g.geographic
  assert.equal(g.geography.buildings.length, 1)
  assert.equal(g.geography.masks.length, 1)
  assert.deepEqual(g.geography.parts, [{ building: 'lodge', part: 'wing', evidence: 'survey' }])
  assert.deepEqual(q.crossings(40, 60), [
    { bridge: 'deck', water: 'creek', start: 43, end: 55, evidence: 'survey' },
  ])
  assert.deepEqual(q.crossings(55, 120), [])
  assert.deepEqual(
    q.landmarks(55, 120).map((r) => [r.seq, r.building, r.place]),
    [
      [1, 'lodge', 'bar'],
      [1, 'lodge', 'hotel'],
      [2, 'lodge', 'bar'],
      [2, 'lodge', 'hotel'],
    ],
  )
  assert.equal(q.landmarks(0, 40).length, 0)
  assert.deepEqual(q.landmarks(45, 45), [])
  assert.equal(q.provenance(49, 'crossing')[0].source, 'field')
  assert.equal(q.provenance(65, 'visible')[0].release, 'test')
  assert.deepEqual(
    q.provenance(65, 'place').map((r) => r.value),
    ['bar', 'hotel'],
  )
  assert.equal(q.forestMetres(), 80)
  assert.deepEqual(g.geography.coverMetres, { forest: 80, open: 0, unknown: 40 })
  assert.equal(q.forestMetres(20, 70), 50)
  assert.deepEqual(q.provenance(25, 'width'), [
    {
      seq: 0,
      way: 1,
      field: 'width',
      value: 5,
      start: 0,
      end: 40,
      observation: 'width',
      method: 'Reviewed M70 carriageway match',
      confidence: 'mapped',
      source: 'topo',
      name: 'IGN BD TOPO',
      release: null,
      date: '2026-12-24',
      resolution: null,
    },
  ])
  assert.equal(q.provenance(60, 'surface')[0].value, 'gravel')
  assert.equal(g.geography.surfaces.find((s) => s.start === 60).way, 42)
  assert.equal(q.provenance(59.99, 'surface')[0].value, 'asphalt')
  assert.equal(q.provenance(120, 'surface')[0].confidence, 'estimated')
  assert.equal(q.visible()[0].start, 60)
  const plain = open(t, course)
  for (const key of ['points', 'calls', 'splits']) assert.deepEqual(g[key], plain[key])
  assert.equal(await g.finish(60, [20, 40]), true)
  assert.equal(await g.finish(64, [23, 45]), false)
  assert.deepEqual(g.bestSplits, [20, 40])
  const restored = open(t, { ...course, facts: JSON.parse(JSON.stringify(facts)) })
  assert.deepEqual(restored.geography, g.geography)
  assert.deepEqual(restored.geographic.crossings(), q.crossings())
  assert.deepEqual(restored.geographic.provenance(25, 'width'), q.provenance(25, 'width'))
})

test('untrusted evidence cannot produce a crossing or cue and a bad revision leaves the open graph usable', async (t) => {
  const good = open(t, { ...course, facts })
  const unknown = structuredClone(facts)
  unknown.observations.at(-1).confidence = 'ambiguous'
  unknown.views.push({ ...unknown.views[0], evidence: 'absent' })
  unknown.crossings.push({ ...unknown.crossings[0], evidence: 'absent' })
  const g = open(t, { ...course, facts: unknown })
  assert.deepEqual(g.geography.cues, [])
  assert.deepEqual(g.geography.crossings, [])
  const invalid = structuredClone(facts)
  invalid.sections[1].start = 0
  for (const candidate of [invalid, { ...facts, revision: 'other-course' }]) {
    assert.throws(() => openStage({ ...course, facts: candidate }), /Invalid geographic revision/)
    await assert.rejects(saveCourse({ ...course, facts: candidate }), /Invalid geographic revision/)
  }
  assert.equal(good.geographic.visible().length, 1)
  assert.equal(good.geographic.forestMetres(), 80)
})

test('two places share one rendered building and driving works with the database closed and fetch disabled', (t) => {
  const g = open(t, { ...course, facts })
  const road = new Road(g, course.surface)
  g.close()
  const requests = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'))
  const scene = new Scene()
  // Three only needs a canvas for the procedural wall material in this fixture.
  const previous = globalThis.document
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) }
  try {
    summitScene(scene, road, { lon: 7, lat: 44, sx: 80000, sz: 111132 }, { ground: () => ({ y: 0 }) }, {})
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
  assert.deepEqual(
    scene.children.map((object) => object.name),
    ['lodge'],
  )
  assert.equal(scene.children[0].children.length, 2) // walls and roof
  const car = new Drive(road)
  for (let i = 0; i < 120; i++) car.step({ gas: 1 }, 1 / 120)
  assert.ok(car.s > 0)
  assert.equal(requests.mock.callCount(), 0)
})

test('reversal mirrors crossing positions and selects only the independently verified opposite approach', (t) => {
  const reversed = open(t, {
    ...course,
    points: points.toReversed(),
    facts: reverseFacts(facts),
    surfaceSpans: reverseSurfaces(course.surfaceSpans),
  })
  assert.ok(Math.abs(reversed.geographic.visible()[0].start - 12) < 1e-8)
  assert.equal(reversed.geographic.visible().length, 1)
  assert.equal(reversed.geographic.forestMetres(), 80)
  assert.ok(Math.abs(reversed.geographic.crossings()[0].start - 65) < 1e-8)
  assert.deepEqual(reversed.geography.buildings[0].near, [0, 1])
})

test('only independently confirmed clear views can supply scenic credit or a cue',t=>{
  const data=structuredClone(facts)
  data.views[0].state='blocked'
  data.outlooks=[
    {id:'valley',direction:1,start:0,end:0.25,state:'visible',evidence:'model'},
    {id:'valley',direction:1,start:0.5,end:0.6,state:'visible',evidence:'survey'},
    {id:'valley',direction:1,start:0.7,end:0.9,state:'unknown',evidence:'survey'},
  ]
  const g=open(t,{...course,facts:data})
  assert.deepEqual(g.geography.cues,[])
  assert.deepEqual(g.geography.outlooks.map(v=>v.confirmed),[false,true])
  assert.equal(reverseFacts(data).outlooks.at(-1).direction,-1)
})
