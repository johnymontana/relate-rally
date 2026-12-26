import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openSpatial } from '@johnymontana/spatially-relate'
import { Road, Drive } from '../drive.js'
import {
  placeInfrastructure,
  projectInfrastructure,
  reverseInfrastructure,
  validInfrastructure,
} from './infrastructure.js'
import { addRoadside } from '../roadside.js'
import { safetyPlan } from './safety.js'
import { occupancy } from './occupancy.js'
import { earth } from './ground.js'
import { measure } from '../graph/course.js'
import { openStage } from '../graph/stage.js'
import { courseFacts, reverseFacts } from '../graph/facts.js'
import cover from './camp-cover.json' with { type: 'json' }

const wasm = (name) => readFileSync(new URL(import.meta.resolve(name)))
const geo = { lon: 0, lat: 0, alt: 0, sx: 1, sz: 1 }
const points = Array.from({ length: 81 }, (_, i) => ({ x: 0, z: -i * 1.5, y: 0 }))
const feature = (id, kind, coordinates) => ({ id, kind, osm: 'osm/' + id, coordinates })
const pole = feature('pole', 'pylon', [15, 50])
const axis = feature('lift', 'platter', [
  [15, 30],
  [15, 50],
  [15, 70],
])
const road = new Road({ points, length: 120, geography: {} }, 'asphalt')
const clear = { hit: () => undefined }

test('project distinct switchback occurrences without cloning a pylon or inferring a connection', async (t) => {
  const store = await openSpatial({
    relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
    spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
    ontology: false,
  })
  t.after(() => store.close())
  const folded = [...points, ...points.toReversed().map((p) => ({ ...p, x: 30 }))]
  const g = { ...geo, points: folded }
  const items = projectInfrastructure(store, g, [pole, axis])
  assert.equal(items.length, 1)
  assert.deepEqual(items[0].points, [[15, -50]], 'north of the origin is negative world Z')
  assert.equal(items[0].locations.length, 2)
  assert.equal(items[0].ambiguous, true)
  assert.deepEqual(items[0].lines, ['lift'])
  const placements = placeInfrastructure(items, road, clear)
  assert.ok(validInfrastructure(placements))
  const reverse = reverseInfrastructure(placements)
  assert.deepEqual(reverse[0].points, items[0].points)
  const [a, b] = items[0].locations
  assert.equal(a.offset, b.offset, 'the inside of both bends is on the right')
  assert.equal(reverse[0].locations[0].offset, -a.offset)
  const length = measure(folded).at(-1).meters
  const c = {
    id: 'switchback',
    name: 'Folded road',
    length,
    points: folded,
    surface: 'asphalt',
    surfaceSpans: [{ surface: 'asphalt', end: 1 }],
  }
  const facts = { ...courseFacts(c, g), infrastructure: placements }
  const stage = openStage({ ...c, facts })
  t.after(() => stage.close())
  assert.equal(stage.geography.placements.length, 2)
  assert.ok(stage.geography.placements.every((p) => p.id === 'pole' && p.ambiguous))
  assert.equal(stage.geography.infrastructure.length, 1)
  assert.ok(!stage.context.some((h) => h.subject === 'pole'))
  assert.deepEqual(reverseFacts(facts).infrastructure, reverse)
  const unknown = placeInfrastructure(projectInfrastructure(store, g, [pole]), road, clear)
  assert.match(unknown[0].reason, /alignment/)
  const draw = (features) => {
    const boxes = []
    addRoadside(features, [], 0, length, length, { ground: () => ({ y: 0 }) }, (...box) => boxes.push(box))
    return boxes
  }
  assert.deepEqual(draw(unknown), [])
  assert.deepEqual(draw(placements), draw(reverse))
  assert.equal(draw(placements).length, 24)
  assert.ok(
    draw(placements).every((b) => b[5] < 2),
    'no speculative cable',
  )
  assert.equal(projectInfrastructure(store, { ...geo, points }, [pole, axis])[0].locations.length, 1)
})

test('modelled rails protect gate and entrance gaps, follow contact on both sides and ignore detail settings', () => {
  const land = {
    ground: () => ({ y: -6 }),
    mask: {
      hit: (a, r, b) =>
        a.x < 0 && Math.max(a.z, b.z) > -53 && Math.min(a.z, b.z) < -49 ? { kind: 'entrance' } : undefined,
    },
  }
  const runs = safetyPlan(road, land)
  assert.ok(runs.some((r) => r.side < 0) && runs.some((r) => r.side > 0))
  assert.ok(!runs.some((r) => r.side < 0 && r.end > 49 && r.start < 53))
  assert.ok(runs.some((r) => r.side > 0 && r.start < 51 && r.end >= 51))
  assert.ok(!runs.some((r) => (r.start <= 10 && r.end >= 10) || r.end >= 118))
  for (const side of [-1, 1]) {
    const r = runs.find((r) => r.side === side && r.start > 55)
    const car = new Drive(road)
    car.reset(r.start)
    car.d = 10 * side
    car.step({}, 1 / 120)
    assert.ok(Math.abs(side * (r.a.x - car.d) - 0.07 - 1.08 - 0.04) < 1e-6)
  }
  const boxes = []
  addRoadside([], runs, -15, 150, 120, land, (...box) => boxes.push(box))
  assert.equal(boxes.length, runs.length * 4)
  const back = new Road({ points: points.toReversed(), length: 120, geography: {} }, 'asphalt')
  const opposite = safetyPlan(back, land)
  for (const r of runs) {
    const o = opposite.find((q) => q.side === -r.side && q.start === 120 - r.end)
    assert.ok(o)
    assert.ok(Math.hypot(o.a.x - r.b.x, o.a.z - r.b.z) < 1e-5)
  }
})

test('gate footprints and conflicting props stay in review, a wall reserves its entire polyline', () => {
  const mask = occupancy(road, geo)
  const station = { points: [[10, -70]], kind: 'aerialway_station', yaw: 0, id: 'station' }
  const wall = {
    points: [
      [-10, -65],
      [-10, -80],
    ],
    kind: 'retaining_wall',
    id: 'wall',
  }
  const items = placeInfrastructure(
    [station, { ...station, id: 'overlap' }, wall, { ...station, id: 'start', points: [[5, -10]] }],
    road,
    mask,
  )
  assert.equal(items[0].reason, undefined)
  assert.match(items[1].reason, /overlap/)
  assert.equal(items[2].reason, undefined)
  assert.match(items[3].reason, /gate/)
  const placed = new Road({ points, length: 120, geography: { infrastructure: items } }, 'asphalt')
  assert.equal(occupancy(placed, geo).hit({ x: -10, z: -71 }).id, 'wall')
})

test('local IGN vegetation cell suppresses synthetic conifers in the lift opening only', () => {
  const r = new Road({ points, length: 120, geography: { campCover: cover } }, 'asphalt')
  const land = earth(r, { terrain: null }, geo)
  assert.equal(land.clearing({ x: 7.4023451, z: -43.9892517 }), true)
  assert.equal(land.clearing({ x: 7.3975, z: -43.99 }), false)
  assert.equal(land.clearing({ x: 7.42, z: -43.99 }), false)
})
