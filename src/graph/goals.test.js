import test from 'node:test'
import assert from 'node:assert/strict'
import { drivingGoals, landscapeGoals, longestClimb, outlookGoal } from './goals.js'
import { landscapeZones } from '../geo/landscape.js'

test('sustained climb rewards continuity, bridges brief flats and does not credit simulated height', () => {
  const samples = Array.from({ length: 201 }, (_, i) => ({ meters: 5 * i, y: i / 4 }))
  const up = (rows) => drivingGoals(['climb'], rows, []).climb
  const continuous = up(samples)
  const interrupted = samples.map(({ meters }) => ({
    meters,
    y: meters <= 400 ? meters / 12 : meters <= 600 ? (800 - meters) / 12 : (meters - 400) / 12,
  }))
  assert.equal(interrupted.at(-1).y, samples.at(-1).y)
  assert.ok(up(interrupted).bonus < continuous.bonus / 2)
  assert.equal(continuous.metres, 1000)
  assert.equal(up(samples.map((p) => ({ ...p, y: -p.y }))).metres, 0)
  assert.equal(
    up(samples.map((p) => ({ ...p, y: p.meters >= 490 && p.meters < 510 ? 24.5 : p.y }))).metres,
    1000,
  )
  assert.equal(drivingGoals(['climb'], samples, [], false).climb.known, 0)
})

test('centred grades join stepped heights and require sixty metres of ascent', () => {
  const stairs = Array.from({ length: 25 }, (_, i) => ({ meters: 5 * i, y: Math.floor(i / 6) }))
  assert.deepEqual(longestClimb(stairs), [[15, 120]])
  const slope = stairs.map(({ meters }) => ({ meters, y: meters * 0.02 }))
  assert.deepEqual(longestClimb(slope.slice(0, 12)), [])
  assert.deepEqual(longestClimb(slope.slice(0, 13)), [[0, 60]])
  assert.deepEqual(longestClimb([slope[0], ...slope]), [[0, 120]])
})

test('repeated forest outlines, named villages and multiple businesses are counted by traversed metres', () => {
  const route = [
    [0, 0],
    [1000 / 111320, 0],
  ]
  function box(id, start, end, tags) {
    const geometry = [
      [start, -20],
      [end, -20],
      [end, 20],
      [start, 20],
      [start, -20],
    ].map(([x, y]) => ({ lon: x / 111320, lat: y / 111132 }))
    return { id, type: 'way', geometry, tags }
  }
  const village = { place: 'village', name: 'Summit' }
  const elements = [
    box(1, 0, 420, { natural: 'wood' }),
    box(2, 200, 600, { landuse: 'forest' }),
    box(3, 640, 810, village),
    box(4, 700, 860, village),
    box(5, 500, 750, { amenity: 'cafe' }),
    box(6, 700, 850, { shop: 'bakery' }),
  ]
  const zones = landscapeZones({ elements })
  assert.equal(zones.length, 4)
  assert.deepEqual(landscapeZones({ elements, remark: 'timeout' }), [])
  const { forest, villages } = landscapeGoals(['forest', 'villages'], route, { zones })
  assert.equal(forest.metres, 600)
  assert.equal(forest.known, 600)
  assert.equal(Math.round(forest.total), 1000)
  assert.equal(villages.count, 1)
  assert.equal(villages.metres, 220)
  const repeat = landscapeGoals(['villages'], [...route, route[0]], { zones })
  assert.equal(repeat.villages.count, 2)
  assert.equal(repeat.villages.metres, 440)
})

test('only supported approach windows count, with modelled, occluded and reverse views withheld', () => {
  const views = [
    { start: 10, end: 60, confirmed: false },
    { start: 0, end: 45, confirmed: true, state: 'blocked' },
    { start: 50, end: 100, confirmed: true, direction: -1 },
  ]
  assert.equal(outlookGoal(300, views).metres, 0)
  const supported = outlookGoal(300, [
    ...views,
    { start: 12, end: 30, confirmed: true },
    { start: 20, end: 42, confirmed: true },
  ])
  assert.equal(supported.metres, 30)
  assert.equal(supported.bonus, 0)
})
