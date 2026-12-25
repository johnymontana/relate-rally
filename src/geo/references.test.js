import assert from 'node:assert/strict'
import { test, after } from 'node:test'
import { readFileSync } from 'node:fs'
import { openSpatial } from '@johnymontana/spatially-relate'
import { CatmullRomCurve3, Vector3 } from 'three'
import { courseGeo, Road } from '../drive.js'
import { inspectAt } from '../inspection.js'
import { calibrate, partition, sourceAt, drivenAt } from './references.js'
import { sectionLines } from './footprints.js'
import { encounters } from './encounters.js'
import { measure, reverseSurfaces } from '../graph/course.js'
import { openStage } from '../graph/stage.js'
import { courseFacts, reverseFacts, validateFacts } from '../graph/facts.js'
import { distance } from './presets.js'

const bytes = (name) => readFileSync(new URL(import.meta.resolve(name)))
const store = await openSpatial({
  relateWasm: bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: bytes('@johnymontana/spatially-relate/spatial.wasm'),
  ontology: false,
})
const close = (a, b, tolerance = 1e-7) => assert.ok(Math.abs(a - b) <= tolerance, a + ' vs ' + b)

function fixture(coords, links) {
  const route = coords.map(([x, y, h = 0]) => [x / 111320, y / 111132, h])
  let length = 0
  const visits = links.map(([first, last, link, from, to, surface = 'asphalt']) => {
    const planarStart = length
    for (let i = first; i < last; i++) length += distance(route[i], route[i + 1])
    return {
      first,
      last,
      link,
      way: 70 + link,
      from,
      to,
      planarStart,
      planarEnd: length,
      surface,
      inferred: false,
    }
  })
  const draft = { id: 'stage', name: 'Bridge', route, length, visits, surface: 'asphalt' }
  const geo = courseGeo(draft)
  calibrate(draft, geo)
  return { draft, geo, linear: draft.linear, length: measure(geo.points).at(-1).meters }
}

test('a tagged hairpin on a steep grade is stationed at the interpolated smoothed sample', (t) => {
  const coords = [
    [0, 0, 0],
    [29, 0, 10],
    [44, 6, 23],
    [46, 14, 24],
    [41, 18, 24],
    [3, 18, 24],
  ]
  const { draft, geo, length, linear } = fixture(coords, [
    [0, 2, 3, 0.19, 0.6],
    [2, 5, 4, 0.8, 0.05, 'gravel'],
  ])
  const curve = new CatmullRomCurve3(coords.map(([x, y, z]) => new Vector3(x, z, -y)))
  curve.arcLengthDivisions = coords.length * 4
  const arc = curve.getLengths()
  const index = ((arc[9] * 0.4 + arc[10] * 0.6) / arc.at(-1)) * (geo.points.length - 1)
  const samples = measure(geo.points)
  const k = Math.floor(index)
  const expected = samples[k].meters + (index - k) * (samples[k + 1].meters - samples[k].meters)
  const m = draft.surfaceSpans[0].end * length
  close(m, expected, 0.001)
  assert.ok(Math.abs(m - (linear.visits[0].planarEnd / draft.length) * length) > 1)
  for (const v of linear.visits) {
    const at = (v.start + 0.3 * (v.end - v.start)) * length
    close(drivenAt(linear, v, sourceAt(linear, v, at)), at)
  }
  const facts = courseFacts(draft, geo)
  const g = openStage({ ...draft, points: geo.points, facts })
  t.after(g.close)
  const road = new Road(g, draft.surface)
  for (const [d, s] of [
    [m - 0.001, 'asphalt'],
    [m, 'gravel'],
    [length, 'gravel'],
  ]) {
    assert.equal(road.surfaceAt(d), s)
    const reading = inspectAt({ road, facts, calls: g.calls }, d)
    assert.equal(reading.material.surface, s)
    assert.equal(reading.section.visit, d < m ? 0 : 1)
    assert.equal(g.geographic.provenance(d, 'surface')[0].value, s)
  }
  const r = reverseFacts(facts)
  const back = openStage({
    ...draft,
    points: geo.points.toReversed(),
    surfaceSpans: reverseSurfaces(draft.surfaceSpans),
    facts: r,
  })
  t.after(back.close)
  assert.equal(back.geography.sections[0].sourceStart, g.geography.sections.at(-1).sourceEnd)
})

test('exact cuts for a short bridge, duplicate locks and sub-metre finish preserve shared coordinates', () => {
  const { geo, linear, length } = fixture(
    [
      [0, 0],
      [50, 0],
      [100, 0],
    ],
    [
      [0, 1, 11, 0, 0.5],
      [1, 2, 12, 0.5, 1],
    ],
  )
  const at = (m) => m / length
  const bridge = { start: at(49), end: at(50) }
  const cuts = partition(linear, length, [bridge, bridge, { start: at(length - 0.35), end: 1 }])
  close((1 - cuts.at(-1).start) * length, 0.35)
  assert.ok(cuts.some((s) => s.end === bridge.start) && cuts.some((s) => s.start === bridge.end))
  const lines = sectionLines(geo, cuts)
  for (const [i, s] of cuts.entries()) {
    assert.ok(s.end > s.start && (s.end - s.start) * length <= 40.00001)
    assert.equal(s.start, i ? cuts[i - 1].end : 0)
    if (i) assert.deepEqual(lines[i].coordinates[0], lines[i - 1].coordinates.at(-1))
    close((lines[i].coordinates.at(-1)[0] - lines[0].coordinates[0][0]) * geo.sx, s.end * length)
  }
})

function outAndBack() {
  const { draft, geo, linear, length } = fixture(
    [
      [0, 0],
      [50, 0],
      [100, 0],
      [50, 0],
      [0, 0],
    ],
    [
      [0, 2, 5, 0.1, 0.9],
      [2, 4, 5, 0.9, 0.1],
    ],
  )
  const sections = partition(linear, length)
  const building = {
    id: 'hut',
    ring: [
      [0, 0],
      [0.001, 0],
      [0, 0.001],
    ],
    height: 4,
    near: [0, sections.length - 1],
    place: { id: 'hostel', point: [20 / geo.sx, 6 / geo.sz], name: 'Hostel', category: 'lodging' },
  }
  const spatial = encounters(store, geo, [building])
  const facts = courseFacts(draft, geo, { sections, buildings: [building], spatial })
  facts.sources.push(
    { id: 'overture', name: 'Overture Transportation', release: 'fixture' },
    { id: 'player', name: 'Local edit', release: 'edit/1' },
  )
  const observation = {
    subject: 'osm/way/75',
    visit: 0,
    field: 'width',
    unit: 'm',
    start: 0,
    end: sections[0].end,
  }
  facts.observations.push(
    {
      ...observation,
      id: 'estimate',
      method: 'Overture linear reference',
      from: 0.15,
      to: 0.22,
      raw: 4.1,
      confidence: 'estimated',
      source: 'overture',
      conflict: true,
    },
    {
      ...observation,
      id: 'edit',
      source: 'player',
      confidence: 'edited',
      method: 'Player correction',
      raw: 5,
      value: 5,
      dependsOn: ['estimate'],
    },
  )
  Object.assign(sections[0], { bank: 0.02, left: 2, right: 3, width: 5, widthEvidence: 'edit' })
  return { facts, draft, geo, length }
}

test('out and back retains both occurrences, a single building and traceable correction', (t) => {
  const { facts, draft, geo, length } = outAndBack()
  const restored = JSON.parse(JSON.stringify(facts))
  const graph = openStage({ ...draft, points: geo.points, facts: restored })
  t.after(graph.close)
  const { sections, buildings } = graph.geography
  assert.notEqual(sections[0].key, sections.at(-1).key)
  assert.equal(sections[0].sourceKey, sections.at(-1).sourceKey)
  assert.equal(graph.geographic.landmarks().length, 2)
  assert.equal(buildings.length, 1)
  assert.equal(graph.geographic.provenance(0, 'width')[0].observation, 'edit')
  assert.equal(graph.geographic.provenance(length, 'width')[0].observation, 'default')
  const [station] = facts.stations
  assert.equal(station.ambiguous, true)
  close(Math.abs(station.offsetM), 6)
  const reversed = reverseFacts(restored)
  assert.equal(reversed.stations[0].offsetM, -station.offsetM)
  assert.equal(reversed.sections.at(-1).left, 3)
  assert.equal(reversed.sections.at(-1).bank, -0.02)
  validateFacts(reversed, draft.id, length, draft.surfaceSpans)
  const twice = reverseFacts(reversed)
  validateFacts(twice, draft.id, length, draft.surfaceSpans)
  assert.deepEqual(twice.linear, facts.linear)
  assert.deepEqual(twice.buildings, facts.buildings)
  for (const [i, s] of twice.sections.entries()) {
    close(s.start, facts.sections[i].start)
    assert.equal(s.sourceStart, facts.sections[i].sourceStart)
    assert.equal(s.left, facts.sections[i].left)
  }
})

test('corrupt stationing and orphan or circular evidence identify the broken reference', () => {
  const { draft, facts, length } = outAndBack()
  for (const [path, damage] of [
    ['unit', (f) => (f.linear.unit = 'ft')],
    ['version', (f) => (f.linear.version = 2)],
    ['anchors', (f) => (f.linear.anchors[1][1] = -1)],
    ['sections', (f) => (f.sections[0].sourceStart = 0.8)],
    ['visits', (f) => (f.linear.visits[0].from = 20)],
    ['stations', (f) => (f.stations[0].building = 'missing')],
    ['dependency', (f) => (f.observations.at(-1).dependsOn = ['missing'])],
    ['dependency', (f) => (f.observations.at(-2).dependsOn = ['edit'])],
    ['interval', (f) => (f.observations.at(-1).end = 0)],
    ['unit', (f) => (f.observations.at(-1).unit = 'mph')],
    ['widthEvidence', (f) => (f.sections[0].widthEvidence = 'missing')],
  ]) {
    const other = structuredClone(facts)
    damage(other)
    assert.throws(() => validateFacts(other, draft.id, length, draft.surfaceSpans), new RegExp(path))
  }
})
after(() => store.close())
