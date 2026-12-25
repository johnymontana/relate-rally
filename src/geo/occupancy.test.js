import test from 'node:test'
import assert from 'node:assert/strict'
import { Road } from '../drive.js'
import { approaches } from './branches.js'
import { occupancy } from './occupancy.js'
import { earth } from './ground.js'
import { distance } from './presets.js'
import { asWays } from './roads.js'

const geo = { lon: 0, lat: 0, alt: 0, sx: 1, sz: 1 }
const course = {
  terrain: { bounds: [-200, -200, 200, 200], width: 2, height: 2, data: new Float32Array(4).fill(3) },
}
const rect = (x, z, w, h) => [
  [x, -z],
  [x + w, -z],
  [x + w, -z - h],
  [x, -z - h],
]
const at = (x, z) => ({ x, z })
const points = Array.from({ length: 41 }, (_, i) => ({ x: 0, z: -3 * i, y: 0 }))
const stage = (geography = {}) => new Road({ points, length: 120, geography }, 'asphalt')

test('only a shared source node on the raced level creates a bounded visual fork', () => {
  const live = asWays({
    elements: [
      {
        type: 'way',
        id: 8,
        geometry: [
          { lon: 0, lat: 0 },
          { lon: 1, lat: 1 },
        ],
        tags: { bridge: 'yes' },
      },
    ],
  })
  assert.equal(live[0].level, 1)
  const nodes = [1, 2, 3, 4, 5].map((key) => ({ key }))
  const edges = [
    { id: 0, a: 0, b: 1, meters: 200 },
    {
      id: 1,
      a: 0,
      b: 2,
      wayId: 8,
      line: [
        [0, 0],
        [0, 0.002],
      ],
    },
    { id: 2, a: 0, b: 3, wayId: 9, level: 1 },
    { id: 3, a: 1, b: 2, wayId: 10 },
    {
      id: 4,
      a: 4,
      b: 2,
      wayId: 11,
      line: [
        [0, 0],
        [0, 0.002],
      ],
    },
  ]
  const forks = approaches({ nodes, edges }, { links: [0], vertices: [0, 1] }, [
    { link: 0, first: 0, last: 10, planarStart: 0, planarEnd: 150 },
  ])
  assert.equal(forks.length, 1)
  assert.equal(forks[0].junction, '1')
  assert.ok(Math.abs(distance(...forks[0].line) - 45) < 0.01)
})

test('swept placements catch narrow entrances, inner walls and competing features across tile seams', () => {
  const zones = [
    { kind: 'entrance', id: 'entry', ring: rect(4, -13.1, 9, 0.2) },
    { kind: 'water', id: 'stream', ring: rect(13, -20, 1, 4) },
    { kind: 'sidewalk', id: 'walk', ring: rect(13, -20, 1, 4) },
    { kind: 'wall', id: 'high', level: 1, ring: rect(20, -30, 12, 2) },
  ]
  const buildings = [{ id: 'roof', ring: rect(16, -20, 20, 12), holes: [rect(18, -18, 16, 8)] }]
  for (const coverZones of [zones, zones.toReversed()]) {
    const mask = occupancy(stage({ coverZones, buildings }), geo)
    const a = at(4.24, -12),
      b = at(4.24, -15)
    assert.equal(mask.hit(a), undefined)
    assert.equal(mask.hit(b), undefined)
    assert.equal(mask.hit(a, 0.14, b)?.id, 'entry')
    assert.ok(mask.debug(12).rejected.some((r) => r.id === 'entry'))
    assert.equal(mask.hit(at(22, -14), 3.9), undefined)
    assert.equal(mask.hit(at(22, -14), 4)?.id, 'roof')
    assert.equal(mask.hit(at(13.4, -17))?.kind, 'water')
    assert.equal(mask.hit(at(19, -29), 1.2), undefined)
    assert.equal(mask.hit(at(19, -29), 1.2, at(19, -29), 1)?.id, 'high')
  }
})

test('both edges of a variable road and the full crown stay protected', () => {
  const road = stage({
    sections: [
      { start: 0, left: 2, right: 5 },
      { start: 60, left: 4, right: 2 },
    ],
  })
  const mask = occupancy(road, geo)
  assert.ok(mask.hit(at(4.9, -30)))
  assert.equal(mask.hit(at(-3, -30)), undefined)
  assert.ok(mask.hit(at(-3, -30), 1))
  assert.ok(mask.hit(at(-3, -80)))
  assert.equal(mask.hit(at(4, -80), 1), undefined)
  assert.ok(mask.hit(at(3.4, -60)))
})

test('a confirmed deck leaves ground beneath it while a nearby lower switchback limits the upper cut', () => {
  const deck = stage({ crossings: [{ start: 35, end: 85 }] })
  const land = earth(deck, course, geo)
  assert.equal(land.ground(0, -60).y, 3)
  assert.equal(land.mask.hit(at(0, -60)), undefined)
  assert.ok(land.mask.hit(at(0, -60), 0, at(0, -60), null))
  const base = earth(stage(), course, geo)
  assert.ok(base.ground(0, -60).y < 0)
  const folded = [...points, ...points.toReversed().map((p) => ({ ...p, x: 8, y: 12 }))]
  const road = new Road(
    {
      length: 240 + Math.hypot(8, 12),
      points: folded,
      geography: {
        sections: [
          { start: 0, right: 6, left: 3 },
          { start: 127, left: 2, right: 2 },
        ],
      },
    },
    'asphalt',
  )
  const terrain = earth(road, course, geo)
  assert.ok(terrain.ground(5, -60).y < 0)
  assert.ok(terrain.ground(8, -60).y > 11)
})
