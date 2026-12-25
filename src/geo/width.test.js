import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { asWays } from './roads.js'
import { mappedWidth, metres, NarrowRoad } from './width.js'
import { prepareNetwork } from './network.js'
import { calibrate } from './references.js'
import { courseGeo, Road, lateralPoint, Drive } from '../drive.js'
import { courseFacts, reverseFacts } from '../graph/facts.js'
import { planCourse } from '../graph/planner.js'
import { openStage } from '../graph/stage.js'
import { gameplay } from '../graph/revision.js'

await init({
  module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, a + ' vs ' + b)
function build(tags = {}, profile, assist = false) {
  const road = {
    type: 'way',
    id: 68,
    nodes: [1, 2],
    geometry: [
      { lon: 0.001, lat: 0.005 },
      { lon: 0.009, lat: 0.005 },
    ],
    tags: { highway: 'secondary', surface: 'asphalt', ...tags },
  }
  const terrain = { bounds: [0, 0, 0.01, 0.01], width: 2, height: 2, data: new Float32Array(4) }
  const network = prepareNetwork(
    asWays({ elements: [road] }),
    [
      [0, 0],
      [0.01, 0],
      [0.01, 0.01],
      [0, 0.01],
    ],
    terrain,
  )
  const planned = planCourse(network, terrain, { distance: 500 })
  const c = {
    ...planned,
    id: 'test68',
    roadSource: 'OpenStreetMap',
    terrain,
    roadProfiles: profile ? [profile] : [],
    geometryAssists: assist ? { minimumWidth: 2.4 } : undefined,
  }
  const geo = courseGeo(c)
  calibrate(c, geo)
  const facts = courseFacts(c, geo)
  return { ...c, facts, points: geo.points }
}
function open(t, c) {
  const g = openStage(c)
  t.after(g.close)
  return { g, road: new Road(g, c.surface) }
}
const survey = {
  subject: 'osm/way/68',
  method: 'Road control',
  provider: 'field',
  release: 'fixture',
  visit: 0,
  confirmed: true,
  width: 6,
  left: 2,
  right: 4,
  bank: 0.04,
  shoulder: 1.1,
}

test('live widths use explicit lengths and distinguish the shoulder from pavement and lane counts', (t) => {
  assert.equal(metres('5.5 m'), 5.5)
  close(metres('10 ft'), 3.048)
  for (const bad of ['5-7', '3.2;2.8', 'one', '6 lanes', '~7', '-3']) assert.equal(metres(bad), null)
  assert.deepEqual(mappedWidth({ lanes: 3 }), {})
  assert.deepEqual(mappedWidth({ width: '7', parking: 'both' }), {})
  const c = build({ 'width:carriageway': '5.5 m', 'shoulder:width': '0.5 m' })
  const { g, road } = open(t, c)
  assert.equal(road.widthAt(120, -1), 2.75)
  assert.equal(road.widthAt(120, 1), 2.75)
  assert.equal(road.at(120).shoulder, 0.5)
  assert.equal(road.at(120).bank, 0)
  assert.match(g.geographic.provenance(120, 'width')[0].method, /width:carriageway=5.5 m/)
  assert.equal(g.geographic.provenance(120, 'shoulder')[0].value, 0.5)
  assert.equal(g.geographic.provenance(120, 'bank').length, 0)
  const fallback = open(t, build({ lanes: '2' }, { ...survey, confirmed: false }))
  assert.equal(fallback.road.at(110).width, 3.6)
  assert.equal(fallback.g.geographic.provenance(110, 'width')[0].confidence, 'unknown')
})

test('independent edges taper across a connector and flip with surveyed bank and shoulder on reversal', (t) => {
  const c = build({ width: '5.5' }, survey)
  const { road, g } = open(t, c)
  const flip = (input) => ({ ...input, facts: reverseFacts(input.facts), points: input.points.toReversed() })
  const reverse = open(t, flip(c))
  const restored = open(t, flip(flip(c))).road
  assert.equal(g.geographic.provenance(25, 'bank')[0].value, 0.04)
  assert.equal(reverse.g.geographic.provenance(road.length - 25, 'bank')[0].value, -0.04)
  const boundary = road.widths[1].m
  close(road.at(boundary).left, 2.375)
  close(road.at(boundary).right, 3.375)
  for (const m of [0, 50, boundary - 5, boundary, boundary + 4, road.length]) {
    const p = road.at(m),
      r = reverse.road.at(road.length - m)
    close(p.left, r.right)
    close(p.right, r.left)
    close(p.bank, -r.bank)
    close(p.shoulder, r.shoulder)
    close(p.left, restored.at(m).left)
    close(p.bank, restored.at(m).bank)
    for (const d of [-p.left, p.right]) {
      const mesh = lateralPoint(p, d)
      const tire = road.point(m, d),
        back = reverse.road.point(road.length - m, -d)
      for (const axis of ['x', 'y', 'z']) {
        close(mesh[axis], tire[axis])
        close(mesh[axis], back[axis])
      }
    }
  }
  assert.equal(road.at(42).bank, 0.04)
  assert.ok(Object.isFrozen(road.widths))
})

test('contact, rail clearance, recovery and downhill force use the side the car occupies', (t) => {
  const { road } = open(t, build({}, survey))
  for (const model of [0, 1, 2]) {
    const car = new Drive(road, model)
    car.reset(42)
    car.d = 1.5
    car.step({}, 1 / 120)
    assert.equal(car.off, false)
    car.d = -1.5
    car.step({}, 1 / 120)
    assert.equal(car.off, true)
    car.d = -6
    car.step({}, 1 / 120)
    assert.ok(car.d - road.railAt(42, -1) > 1.08)
    car.reset(42)
    assert.equal(car.d, 0)
    assert.equal(car.off, false)
    car.u = 18
    car.step({}, 1 / 120)
    assert.ok(car.v < 0)
  }
  function replay(quality) {
    const car = new Drive(road)
    for (let i = 0; i < 1400; i++) car.step({ gas: 1, side: i > 700 ? 0.12 : 0 }, 1 / 120, { quality })
    return [car.s, car.d, car.u, car.roll]
  }
  assert.deepEqual(replay('low'), replay('high'))
})

test('impossible clearance requests a deliberate assisted revision and preserves its source', (t) => {
  assert.throws(() => build({ width: '1.9' }), NarrowRoad)
  const widened = build({ width: '1.9' }, undefined, true)
  const plain = build({ width: '2.4' })
  const { g, road } = open(t, widened)
  assert.equal(road.at(100).right, 1.2)
  assert.equal(g.geographic.provenance(100, 'width')[0].confidence, 'assisted')
  assert.equal(widened.facts.observations.find((o) => o.id === 'width/0').raw, 1.9)
  const key = (c) => gameplay({ ...c, frozen: { points: c.points } })
  assert.notDeepEqual(key(widened), key(plain))
  assert.throws(() => build({}, { ...survey, bank: 5 }), /Invalid cross section/)
})
