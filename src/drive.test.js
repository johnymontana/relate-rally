import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { clamp, Drive, project, Road, wrap } from './drive.js'
import { measure } from './graph/course.js'
import { drape, presets } from './geo/index.js'
import { decodeTurini } from './geo/terrain.js'

const hz = 120
const dt = 1 / hz
function makeRoad(points, surface) {
  return new Road({ points, length: measure(points).at(-1).meters }, surface)
}
function straight(surface = 'asphalt', rise = 0) {
  return makeRoad(
    [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: rise, z: -1000 },
    ],
    surface,
  )
}
function driveFor(car, seconds, controls) {
  const input = { gas: false, brake: false, hand: false, side: 0, ...controls }
  for (let frame = 0; frame < Math.round(seconds * hz); frame++) car.step(input, dt, false)
}

test('cars launch, shift up, brake, reverse, and respect the start line', () => {
  for (const model of [0, 1, 2]) {
    const car = new Drive(straight(), model)
    driveFor(car, 4, { gas: true })
    assert.ok(car.u > 23 && car.gear > 1)
    assert.ok(car.rpm > 2000 && car.rpm < 9000)
    driveFor(car, 2, { brake: true })
    assert.ok(car.u > 0 && car.u < 12)
    driveFor(car, 2, { brake: true })
    assert.ok(car.u < 0 && car.gear === 1)
    const at = car.s
    driveFor(car, 1, { brake: true })
    assert.ok(car.s < at)
    driveFor(car, 20, { brake: true })
    assert.equal(car.s, 0)
  }
})

test('grade, surface grip and braking change acceleration', () => {
  function speed(surface, rise, controls) {
    const car = new Drive(straight(surface, rise))
    driveFor(car, 4, { gas: true })
    driveFor(car, 1, controls)
    return car.u
  }
  const coast = speed('asphalt', 0, {})
  const handbrake = speed('asphalt', 0, { hand: true })
  const brake = speed('asphalt', 0, { brake: true })
  assert.ok(brake < handbrake && handbrake < coast)
  assert.ok(speed('asphalt', 100, {}) < coast)
  assert.ok(speed('asphalt', -100, {}) > coast)
  assert.ok(speed('gravel', 0, {}) < coast)
})

test('mixed stages use each mapped surface at the same distance in both directions', () => {
  const road = new Road(
    {
      length: 1000,
      points: [
        { x: 0, y: 0, z: 0 },
        { x: 0, y: 0, z: -1000 },
      ],
      surfaceSpans: [
        { surface: 'asphalt', end: 0.25 },
        { surface: 'gravel', end: 0.6 },
        { surface: 'dirt', end: 0.8 },
        { surface: 'asphalt', end: 1 },
      ],
    },
    'asphalt',
  )
  // The road mesh extends past both timing gates.
  assert.equal(road.at(-24).surface, 'asphalt')
  assert.equal(road.at(249.999).surface, 'asphalt')
  assert.equal(road.at(250).surface, 'gravel')
  assert.equal(road.at(600).surface, 'dirt')
  assert.equal(road.at(1030).surface, 'asphalt')
  const car = new Drive(road)
  const speeds = [0, 250, 600, 800].map((start) => {
    car.reset(start)
    driveFor(car, 1, { gas: true })
    return car.u
  })
  assert.ok(speeds[0] > speeds[1] && speeds[1] > speeds[2])
  assert.equal(speeds[3], speeds[0])
  car.reset(251)
  driveFor(car, 1, { brake: true })
  assert.ok(car.s < 250)
  assert.equal(road.point(car.s, car.d).surface, 'asphalt')
  assert.equal(straight('gravel').at(650).surface, 'gravel')
})

test('mirrored steering produces symmetric turns, a barrier impact and a recoverable reset', () => {
  const road = straight()
  const [left, right] = [-1, 1].map((side) => {
    const car = new Drive(road)
    driveFor(car, 2, { gas: true })
    driveFor(car, 0.4, { side })
    assert.ok(car.d * side > 0 && car.yaw * side > 0)
    return car
  })
  assert.ok(Math.abs(left.d + right.d) < 1e-6)
  driveFor(right, 0.6, { side: 1 })
  assert.ok(right.off && right.impact > 0 && right.d < road.width)
  const at = right.s
  right.reset(at)
  assert.equal(right.s, at)
  assert.equal(right.d, 0)
  assert.equal(right.impact, 0)
  assert.equal(right.u, 0)
  assert.equal(right.off, false)
  assert.equal(right.heading, road.at(at).h)
})

// This driver sees a short stretch of road ahead and updates at 20 Hz. It
// can steer and use pedals, but cannot move the car or set its speed directly.
function driver(car) {
  const { road, s, d, heading, u } = car
  const here = road.point(s, d)
  const goal = road.at(s + Math.max(5, u * 0.63))
  const error = wrap(Math.atan2(goal.x - here.x, here.z - goal.z) - heading)
  const side = clamp(error * (1.55 + u * 0.02), -1, 1)

  // Budget 3.5 m/s² for cornering and 4 m/s² for braking before a turn.
  let target = 27
  for (let ahead = 0; ahead < Math.max(14, (u * u) / 12); ahead += 4) {
    const a = road.at(s + ahead),
      b = road.at(s + ahead + 10)
    const curvature = Math.abs(wrap(b.h - a.h)) / 10
    const limit = Math.sqrt(3.5 / Math.max(0.001, curvature) + 8 * Math.max(0, ahead - 2))
    target = Math.min(target, limit)
  }
  return { side, gas: u < target, brake: u > target + 0.8, hand: false }
}

test('a steering and pedal controller can complete each real-world stage without resets', async (t) => {
  const bytes = await readFile(new URL('../public/geo/turini.dem', import.meta.url))
  const terrain = await decodeTurini(new Blob([bytes]))
  for (const [index, preset] of presets.entries()) {
    await t.test(preset.name, () => {
      const { points } = project(drape(preset.route, terrain))
      const road = makeRoad(points, preset.surface)
      const car = new Drive(road, index % 3)
      const assist = index % 2 === 1
      assert.ok(Math.abs(road.length - preset.length) / preset.length < 0.03)
      let input,
        frames = 0,
        off = 0,
        peak = 0
      const timeout = Math.ceil((road.length / 9) * hz)
      while (car.s < road.length && frames < timeout) {
        if (frames % (hz / 20) === 0) input = driver(car)
        car.step(input, dt, assist)
        if (car.off) off++
        peak = Math.max(peak, car.u)
        frames++
      }
      assert.equal(car.s, road.length, 'finish the stage without teleporting or stalling')
      assert.ok(peak > 20, 'reach at least 72 km/h')
      assert.ok(off / frames < 0.03, 'stay on the racing surface for at least 97% of the drive')
    })
  }
})
