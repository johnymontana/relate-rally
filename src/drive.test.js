import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { cars } from './cars.js'
import { profiles } from './controls.js'
import { Drive, project, Road } from './drive.js'
import { driver } from '../scripts/driver.js'
import { measure } from './graph/course.js'
import { defaultStage, drape, presets } from './geo/index.js'
import { turiniPresets } from './geo/presets.js'
import { decodeTurini } from './geo/terrain.js'

const hz = 120
const dt = 1 / hz
function makeRoad(points, surface, surfaceSpans) {
  return new Road({ points, length: measure(points).at(-1).meters, surfaceSpans }, surface)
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
function driveFor(car, seconds, controls, settings = {}) {
  const input = { gas: false, brake: false, hand: false, side: 0, ...controls }
  for (let frame = 0; frame < Math.round(seconds * hz); frame++) car.step(input, dt, settings)
  return car
}

test('all cars launch, shift up, stop on brake, back up in reverse and respect the start line', () => {
  for (const model of cars.keys()) {
    const car = new Drive(straight(), model)
    driveFor(car, 4, { gas: true })
    assert.ok(car.u > 23 && car.gear > 1)
    assert.ok(car.rpm > 2000 && car.rpm < 9000)
    driveFor(car, 2, { brake: true })
    assert.ok(car.u > 0 && car.u < 12)
    driveFor(car, 2, { brake: true })
    assert.equal(car.u, 0)
    assert.equal(car.reverse, false)
    const at = car.s
    driveFor(car, 1, { brake: true })
    assert.equal(car.s, at)
    car.step({ reverse: true }, dt)
    assert.ok(car.reverse && car.gear === 1)
    driveFor(car, 1, { gas: true })
    assert.ok(car.u < 0)
    assert.ok(car.s < at)
    driveFor(car, 20, { gas: true })
    assert.equal(car.s, 0)
    assert.equal(car.u, 0)
  }
})

test('direction changes require a near stop with gas released, including on steep grades', () => {
  for (const rise of [-220, 0, 220]) {
    const car = new Drive(straight('dirt', rise))
    car.reset(200)
    car.step({ reverse: true, gas: 0.5 }, dt)
    assert.equal(car.reverse, false)
    for (const reverse of [false, true]) {
      const start = car.s
      driveFor(car, 1, { gas: 0.85 })
      car.step({ reverse: true }, dt)
      assert.equal(car.reverse, reverse)
      assert.ok(reverse ? car.s < start : car.s > start)
      driveFor(car, 3, { brake: 1 })
      assert.equal(car.u, 0)
      const stop = car.s
      const heading = car.heading
      driveFor(car, 1, { brake: 0.6, side: 0.5 })
      assert.equal(car.s, stop)
      assert.equal(car.heading, heading)
      car.step({ reverse: true }, dt)
      assert.equal(car.reverse, !reverse)
    }
  }
})

test('sequential shifts cut torque, reject over-revs and respect the limiter and gear bounds', () => {
  const car = new Drive(straight())
  const manual = { manual: true }
  const shift = (shift) => car.step({ shift, gas: 1 }, dt, manual)
  const accelerate = (seconds) => driveFor(car, seconds, { gas: 1 }, manual)
  shift(-1)
  assert.equal(car.gear, 1)
  accelerate(4)
  assert.ok(car.gear === 1 && car.rpm > 7800 && car.rpm <= 8100 && car.u < 19)
  shift(1)
  assert.ok(car.gear === 2 && car.shift > 0)
  const duringShift = car.front.x + car.rear.x
  shift(1)
  assert.equal(car.gear, 2)
  accelerate(0.8)
  assert.ok(car.u > 21 && car.front.x + car.rear.x > 3 * duringShift)
  shift(-1)
  assert.equal(car.gear, 2, 'first would over-rev')
  driveFor(car, 1, { brake: 1 }, manual)
  shift(-1)
  assert.equal(car.gear, 1)
  for (let i = 0; i < 6; i++) {
    accelerate(0.2)
    shift(1)
  }
  assert.equal(car.gear, 6)
  car.reset(100)
  car.step({ reverse: true }, dt, manual)
  shift(1)
  assert.ok(car.reverse && car.gear === 1)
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
  car.step({ reverse: true }, dt)
  driveFor(car, 1, { gas: true })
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
  // Sample at contact rather than assuming the impact occurred on a particular frame.
  for (let i = 0; i < hz && !right.impact; i++) right.step({ side: 1 }, dt)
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

// Compare manoeuvres from identical rolling starts. A wide test pad keeps
// the barriers and shoulders out of the tyre and weight-transfer measurements.
function approach(surface = 'gravel') {
  const road = straight(surface)
  road.width = 50
  return driveFor(new Drive(road), 2, { gas: 1 })
}

test('tight low-speed turns cannot accelerate a coasting car', () => {
  for (const surface of ['asphalt', 'gravel', 'dirt']) {
    const car = approach(surface)
    driveFor(car, 1, { brake: 0.5 })
    assert.ok(car.u > 4 && car.u < 12)
    for (let frame = 0; frame < 25 * hz && car.u; frame++) {
      const previous = car.u
      car.step({ side: 1 }, dt)
      assert.ok(car.u <= previous)
    }
    assert.equal(car.u, 0)
    assert.equal(car.yaw, 0)
  }
})

test('unassisted wheelspin reflects both the car setup and the surface', () => {
  const launch = (surface, model) =>
    driveFor(new Drive(straight(surface), model), 1, { gas: 1 }, { tc: false })
  const alpine = launch('gravel', 1)
  const works = launch('gravel', 0)
  const tarmac = launch('gravel', 2)
  assert.ok(alpine.spinSlip < works.spinSlip && works.spinSlip < tarmac.spinSlip)
  assert.ok(alpine.u > works.u && works.u > tarmac.u)
  assert.ok(launch('asphalt', 0).spinSlip < works.spinSlip && launch('dirt', 0).spinSlip > works.spinSlip)
})

test('all cars launch uphill without TC and Arctic studs reduce wheelspin and stopping distance', () => {
  function run(model, surface) {
    const launch = new Drive(straight(surface, 100), model)
    driveFor(launch, 2, { gas: 1 }, profiles.sport)
    assert.ok(launch.s > 2 && launch.u > 2 && !launch.tcActive)
    const stop = new Drive(straight(surface), model)
    stop.u = 60 / 3.6
    driveFor(stop, 8, { brake: 1 }, profiles.sport)
    assert.equal(stop.u, 0)
    return { distance: stop.s, spin: launch.spinSlip }
  }
  const results = cars.map((_, model) => {
    const dry = run(model, 'asphalt')
    const gravel = run(model, 'gravel')
    const dirt = run(model, 'dirt')
    const snow = run(model, 'snow')
    const ice = run(model, 'ice')
    assert.ok(dry.distance < gravel.distance && gravel.distance < dirt.distance)
    assert.ok(dry.distance < snow.distance && snow.distance < ice.distance)
    return { dry, snow, ice }
  })
  const arctic = results[3]
  for (const other of results.slice(0, 3)) {
    assert.ok(arctic.dry.distance > other.dry.distance)
    for (const condition of ['snow', 'ice']) {
      assert.ok(arctic[condition].spin < other[condition].spin)
      assert.ok(arctic[condition].distance < 0.85 * other[condition].distance)
    }
  }
})

test('short brake applications on asphalt scale with pressure before ABS limits the demand', () => {
  const speeds = [0, 0.1, 0.3, 0.5, 0.75, 1].map((brake) => {
    const car = new Drive(straight())
    car.u = 60 / 3.6
    car.gear = 3
    return driveFor(car, 0.5, { brake }, profiles.sport).u * 3.6
  })
  for (let i = 1; i < speeds.length; i++) assert.ok(speeds[i] < speeds[i - 1] - 1)
  assert.ok(speeds[1] > 54 && speeds[3] < 49 && speeds[5] < 42)
})

test('threshold braking stops shorter than locked wheels and ABS retains steering', () => {
  function stop(brake, abs) {
    const car = approach()
    const start = car.s
    for (let n = 0; n < 5 * hz && car.u; n++) car.step({ brake }, dt, { abs })
    assert.equal(car.u, 0)
    return car.s - start
  }
  const threshold = stop(0.55, false)
  assert.ok(threshold < stop(0.4, false))
  assert.ok(threshold < stop(1, false))
  assert.ok(stop(1, true) < stop(1, false))

  const turn = (abs) => driveFor(approach(), 0.5, { side: 0.35, brake: 1 }, { abs })
  const locked = turn(false)
  const regulated = turn(true)
  assert.ok(locked.lock > 0.95 && !locked.absActive && Math.abs(locked.yaw) < 0.1)
  assert.ok(regulated.absActive && regulated.lock < 0.05 && regulated.yaw > 0.35)
  driveFor(regulated, 0.25, {})
  assert.equal(regulated.absActive, false)
})

test('trail braking loads the nose, with more turn-in than coasting or braking too hard', () => {
  function trail(brake) {
    const car = driveFor(approach(), 0.2, { brake: 0.35 })
    return driveFor(car, 0.4, { brake, side: 0.4 }, { abs: false })
  }
  const release = trail(0)
  const light = trail(0.25)
  const heavy = trail(0.6)
  assert.ok(light.frontLoad > release.frontLoad && light.front.y > release.front.y)
  assert.ok(light.yaw > release.yaw && light.yaw > heavy.yaw)
  assert.ok(light.lock < 0.02 && heavy.lock > 0.25)
  assert.ok(heavy.u < light.u && light.u < release.u)
})

test('throttle opens the line and left-foot braking changes balance while retaining drive', () => {
  function turn(gas, brake) {
    return driveFor(approach(), 0.5, { side: 0.35, gas, brake })
  }
  const lift = turn(0, 0)
  const power = turn(0.5, 0)
  const overlap = turn(0.5, 0.35)
  const brake = turn(0, 0.35)
  assert.ok(power.yaw < overlap.yaw && overlap.yaw < lift.yaw)
  assert.ok(power.u > overlap.u && overlap.u > brake.u)
  assert.ok(power.frontLoad < overlap.frontLoad && overlap.frontLoad < brake.frontLoad)
  assert.ok(overlap.front.x < 0 && overlap.rear.x > 0)
})

test('on dirt, wheelspin can rotate the rear on power and TC preserves rear grip', () => {
  const exit = (tc) => driveFor(approach('dirt'), 0.8, { side: 0.5, gas: 1 }, { tc })
  const free = exit(false)
  const controlled = exit(true)
  assert.ok(free.spinSlip > 0.8 && !free.tcActive)
  assert.ok(free.rear.rotation > free.front.rotation)
  assert.ok(controlled.spinSlip < 0.05 && controlled.tcActive)
  assert.ok(controlled.rear.y > free.rear.y && controlled.u > free.u)
  assert.ok(free.yaw > controlled.yaw && free.rear.angle > controlled.rear.angle)
  driveFor(controlled, 0.1, {})
  assert.equal(controlled.tcActive, false)
})

test('a Scandinavian flick builds more yaw than a direct turn, in either direction', () => {
  for (const side of [-1, 1]) {
    function enter(preload) {
      const car = driveFor(approach(), 0.35, { side: -side * preload, gas: 0.2 })
      if (preload) assert.ok(car.yaw * side < 0 && car.ay * side < 0)
      driveFor(car, 0.3, { side, brake: 0.23 })
      return driveFor(car, 0.3, { side })
    }
    const direct = enter(0)
    const flick = enter(0.65)
    assert.ok(direct.yaw * side > 0)
    assert.ok(flick.yaw * side > direct.yaw * side * 1.2)
    assert.ok(flick.ay * side > 0 && flick.lock < 0.01)
  }
})

test('progressive handbrake locks the rear independently of ABS and wheel animation follows', () => {
  const corner = (hand) => driveFor(approach(), 0.5, { side: 0.35, hand }, { abs: true })
  const coast = corner(0)
  const tap = corner(0.2)
  const pull = corner(1)
  assert.ok(coast.u > tap.u && tap.u > pull.u)
  assert.ok(coast.yaw < tap.yaw && tap.yaw < pull.yaw)
  assert.ok(pull.front.lock === 0 && pull.rear.lock > 0.99 && !pull.absActive)
  assert.ok(pull.rear.angle > coast.rear.angle && pull.slip > coast.slip)
  const { front, rear } = pull
  const frontAt = front.rotation
  const rearAt = rear.rotation
  driveFor(pull, 0.1, { hand: 1 })
  assert.ok(front.rotation > frontAt + 1 && rear.rotation - rearAt < 0.01)
  driveFor(pull, 0.4, {})
  assert.ok(rear.rotation > rearAt + 1 && pull.lock < 0.01)
})

test('opposite lock catches a slide, with optional countersteer support and driver priority', () => {
  function catchSlide(side, settings) {
    const car = driveFor(approach(), 0.4, { side: 0.5, hand: 1 })
    return driveFor(car, 0.3, { side, gas: 0.3 }, settings)
  }
  const slide = catchSlide(0)
  const caught = catchSlide(-0.5)
  const helped = catchSlide(0, { counter: true })
  assert.ok(helped.guidance < 0 && helped.steer < 0 && helped.yaw < slide.yaw)
  assert.equal(caught.guidance, 0)
  const override = catchSlide(-1, { assist: 'strong', counter: true })
  assert.equal(override.guidance, 0)
  assert.equal(override.steer, catchSlide(-1).steer)
  for (const car of [slide, caught]) driveFor(car, 0.35, { gas: 0.3 })
  assert.ok(Math.abs(caught.yaw) < 0.2 && caught.slip < 0.25)
  assert.ok(slide.slip > 0.7)
})

test('guidance scales independently, yields to a handbrake turn and clears on reset', () => {
  const [off, light, strong] = ['off', 'light', 'strong'].map((assist) => {
    const car = approach()
    car.d = 1.5
    car.step({}, dt, { assist })
    return car
  })
  assert.equal(off.guidance, 0)
  assert.ok(strong.guidance < light.guidance && light.guidance < 0)
  driveFor(strong, 0.4, { side: 0.4, hand: 1 }, { assist: 'strong', counter: true })
  assert.equal(strong.guidance, 0)
  assert.ok(strong.slip > 0 && strong.lock > 0)
  strong.reset()
  assert.deepEqual(strong, new Drive(strong.road))
})

test('a controller can finish every real-world stage without resets on every handling profile', async (t) => {
  const bytes = await readFile(new URL('../public/geo/turini.dem', import.meta.url))
  const terrain = await decodeTurini(new Blob([bytes]))
  for (const [index, preset] of presets.entries()) {
    const stage = turiniPresets.includes(preset)
      ? { ...preset, route: drape(preset.route, terrain) }
      : await defaultStage(preset.id)
    const road = makeRoad(project(stage.route).points, stage.surface, stage.surfaceSpans)
    assert.ok(Math.abs(road.length - preset.length) / preset.length < 0.03)
    const setups = { legacy: index % 2 === 1, ...profiles }
    for (const [name, settings] of Object.entries(setups)) {
      await t.test(preset.name + ' · ' + name, () => {
        const car = new Drive(road, preset.id === 'pikes' ? 3 : index % cars.length)
        let input,
          frames = 0,
          off = 0,
          peak = 0
        const timeout = Math.ceil((road.length / 9) * hz)
        while (car.s < road.length && frames < timeout) {
          if (frames % (hz / 20) === 0) {
            input = driver(car)
            if (settings.manual) input.shift = car.rpm > 7450 ? 1 : car.rpm < 3650 ? -1 : 0
          }
          car.step(input, dt, settings)
          input.shift = 0
          if (car.off) off++
          peak = Math.max(peak, car.u)
          frames++
        }
        assert.equal(car.s, road.length, 'finish the stage without teleporting or stalling')
        assert.ok(peak > 20, 'reach at least 72 km/h')
        assert.ok(off / frames < 0.03, 'stay on the racing surface for at least 97% of the drive')
      })
    }
  }
})
