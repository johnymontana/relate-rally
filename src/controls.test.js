import { practice } from './controls-practice.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { Driver, gamepad, keyboard, preferences, profiles, idle, tick } from './controls.js'
import { Drive, Road } from './drive.js'
import { padLayout, touchInput } from './pad-model.js'
import { motionSteering, requestTilt, tiltDegrees, hapticFeedback } from './motion.js'

test('saved setups migrate steering assistance, validate values and preserve unrelated preferences', () => {
  const defaults = preferences(null)
  assert.equal(defaults.profile, 'sport')
  assert.equal(defaults.mode, 'pad')
  assert.ok(!defaults.telemetry && !defaults.haptics)
  assert.deepEqual(preferences({ assist: true }), defaults)
  const custom = preferences({
    assist: false,
    units: 'mi',
    livery: 2,
    sound: false,
    mode: 'buttons',
    size: 99,
    deadzone: -1,
    abs: 0,
    telemetry: 'true',
    sensitivity: Infinity,
  })
  assert.deepEqual(custom, {
    ...defaults,
    profile: 'custom',
    assist: 'off',
    units: 'mi',
    livery: 2,
    sound: false,
    size: 1.25,
    deadzone: 0,
  })
  for (const profile in profiles) assert.equal(preferences(profiles[profile]).profile, profile)
})

test('arrow keys ramp, change direction immediately, then return to centre at the chosen speed', () => {
  const settings = preferences({ mode: 'arrows' })
  const driver = new Driver(settings)
  driver.send('touch', { side: 1 }, 0)
  const first = driver.sample(10).side
  assert.ok(first > 0 && first < 0.1)
  driver.advance(350, 0.25, () => {})
  assert.equal(driver.value.side, 1)
  driver.send('touch', { side: -1 }, 360)
  assert.equal(driver.sample(360).side, -first)
  driver.advance(500, 0.14, () => {})
  driver.send('touch', idle(), 501)
  const initial = driver.value.side
  settings.returnRate = 0.5
  const slow = driver.sample(520).side - initial
  settings.returnRate = 2
  assert.ok(driver.sample(530).side - initial > 4 * slow)
  driver.advance(650, 0.12, () => {})
  assert.equal(driver.value.side, 0)
})

test('simultaneous keyboard, gamepad, tilt and touch preserve analog pressure and one-shot commands', () => {
  const driver = new Driver(preferences())
  const keys = new Set(['KeyW', 'ArrowRight', 'KeyA', 'Space'])
  driver.send('keys', keyboard(keys, 'KeyQ'), 0)
  driver.send('tilt', { side: -0.6 }, 1)
  driver.send('touch', { brake: 0.44, gas: 0.8 }, 3)
  driver.send('gamepad', { brake: 0.25, side: 0.1 }, 5)
  assert.deepEqual(driver.sample(8), { gas: 1, side: -0.6, hand: 1, brake: 0.44, shift: -1, reverse: false })
  driver.send('keys', keyboard(new Set(), 'KeyV'), 11)
  driver.send('keys', idle(), 12)
  assert.deepEqual(driver.sample(17), { gas: 0.8, side: -0.6, hand: 0, brake: 0.44, shift: 0, reverse: true })
  assert.equal(driver.sample(25).reverse, false)
  driver.send('touch', { hand: true }, 27)
  driver.send('touch', idle(), 29)
  assert.equal(driver.sample(33).hand, 1)
  assert.equal(driver.sample(42).hand, 0)
  driver.send('keys', keyboard(keys, 'KeyE'), 70)
  driver.clear()
  assert.deepEqual(driver.sample(100), idle())
})

test('standard gamepad combines analog triggers and filters stick drift, shifts and pause by edge', () => {
  const pad = {
    axes: [0.05],
    buttons: Array.from({ length: 16 }, (_, i) => ({
      value: i === 7 ? 0.65 : i === 6 ? 0.2 : 0,
      pressed: [0, 1, 5, 9].includes(i),
    })),
  }
  const first = gamepad(pad, preferences())
  assert.ok(first.pause)
  assert.deepEqual(first.input, { side: 0, gas: 0.65, brake: 0.2, shift: 1, hand: 1, reverse: true })
  pad.axes[0] = -1
  const held = gamepad(pad, preferences(), first.pressed)
  assert.ok(!held.pause)
  assert.deepEqual(held.input, { ...first.input, side: -1, shift: 0, reverse: false })
})

function run(fps) {
  const settings = preferences()
  const driver = new Driver(settings)
  const boxes = padLayout(844, 390, settings)
  const pads = touchInput(boxes, settings, 844)
  const car = new Drive(
    new Road(
      {
        length: 1000,
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: -1000 },
        ],
      },
      'gravel',
    ),
  )
  const { gas, pad, brake } = boxes
  const events = [
    [0, pads.start(1, 'gas', gas.x + 24, gas.y + 10)],
    [1333, pads.start(2, 'pad', pad.x + 75, pad.y + 30)],
    [1405, pads.move(2, pad.x + 47, pad.y + 30)],
    [1526, pads.start(3, 'brake', brake.x + 25, brake.y + brake.h * 0.65)],
    [1640, pads.move(2, pad.x + 113, pad.y + 40)],
    [1701, pads.end(3)],
    [1735, pads.end(1)],
    [1741, pads.start(4, 'hand', 0, 0)],
    [1757, pads.end(4)],
    [1825, pads.move(2, pad.x + 43, pad.y + 40)],
    [1934, pads.end(2)],
  ]
  const trace = []
  for (let i = 1; i <= 2 * fps; i++) {
    const end = (i * 1000) / fps
    while (events.length && events[0][0] <= end) {
      const [time, input] = events.shift()
      driver.send('touch', input, time)
    }
    driver.advance(end, 1 / fps, (input) => {
      car.step(input, tick, settings)
      trace.push({ ...input, s: car.s, yaw: car.yaw, d: car.d, u: car.u })
    })
  }
  return trace
}

test('a real touch flick, overlapping pedals and a 16 ms handbrake pull yield identical physics at 30, 60 and 120 fps', () => {
  const trace = run(120)
  assert.equal(trace.length, 240)
  assert.ok(trace.some((s) => s.brake > 0.25 && s.gas > 0.8 && s.side < 0))
  assert.equal(trace.filter((s) => s.hand).length, 2)
  assert.ok(trace.at(-1).s > 10)
  for (const fps of [30, 60, 90, 144]) assert.deepEqual(run(fps), trace)
})

test('stalls discard excess time, keep the last held control, and support an exact finish tick', () => {
  const driver = new Driver(preferences())
  driver.send('keys', { gas: 1 }, 3)
  driver.send('keys', { brake: 1 }, 460)
  let steps = 0
  driver.advance(1000, 1, (state) => {
    assert.equal(state.gas, 0)
    assert.equal(state.brake, 1)
    steps++
  })
  assert.equal(steps, 30)
  driver.advance(1050, 0.05, () => ++steps < 32)
  assert.equal(steps, 32)
})

test('roll projection follows screen rotation and rejects unavailable sensors', async () => {
  const roll = (beta, gamma, rotation) => Math.round(tiltDegrees({ beta, gamma }, rotation))
  assert.equal(roll(0, 20, 0), 20)
  assert.equal(roll(20, 0, 90), 20)
  assert.equal(roll(20, 0, 270), -20)
  assert.equal(roll(0, 20, 180), -20)
  assert.equal(tiltDegrees({ beta: null, gamma: 0 }), null)
  assert.match(await requestTilt({ isSecureContext: false }), /secure/)
  const secure = (DeviceOrientationEvent) => ({ isSecureContext: true, DeviceOrientationEvent })
  assert.match(await requestTilt(secure({ requestPermission: async () => 'denied' })), /denied/)
  assert.match(
    await requestTilt(
      secure({
        requestPermission() {
          throw Error()
        },
      }),
    ),
    /denied/,
  )
  assert.equal(await requestTilt(secure({ requestPermission: async () => 'granted' })), '')
  assert.equal(await requestTilt(secure({})), '')
})

test('tilt zeroes on start, explicit calibration and rotation and releases steering on a stale stream', () => {
  let timeout,
    watchdog,
    now = 0,
    ready = 0,
    lost = 0
  const host = Object.assign(new EventTarget(), {
    screen: { orientation: { angle: 0 } },
    performance: { now: () => now },
    clearTimeout: () => {
      timeout = null
    },
    setTimeout: (fn, delay) => {
      watchdog = delay
      timeout = fn
    },
  })
  const values = []
  const sensor = motionSteering(
    preferences(),
    (n) => values.push(n),
    () => lost++,
    host,
    () => ready++,
  )
  function read(beta, gamma) {
    now += 50
    host.dispatchEvent(Object.assign(new Event('deviceorientation'), { beta, gamma }))
    return values.at(-1)
  }
  assert.equal(watchdog, 2200)
  read(null, null)
  assert.equal(ready, 0)
  assert.equal(read(0, 6), 0)
  assert.ok(read(0, 36) > 0.5)
  assert.equal(watchdog, 250)
  assert.equal(ready, 1)
  sensor.center()
  assert.equal(read(0, 36), 0)
  host.screen.orientation.angle = 90
  assert.equal(read(12, 0), 0)
  assert.ok(read(-20, 0) < -0.5)
  timeout()
  assert.equal(lost, 1)
  assert.equal(read(35, 0), 0)
  assert.equal(timeout, null)
})

test('vibration is optional, debounced and interrupted by barrier contact or pause', () => {
  const events = []
  const feedback = hapticFeedback({
    vibrate(ms) {
      events.push(ms)
      return true
    },
  })
  const car = { gear: 1, u: 15 }
  feedback.update(car, 'asphalt', 100)
  feedback.update(car, 'gravel', 120)
  feedback.update(car, 'gravel', 130)
  feedback.update({ ...car, gear: 2 }, 'asphalt', 610)
  feedback.update({ ...car, gear: 2, lock: 0.8 }, 'asphalt', 800)
  feedback.update({ ...car, gear: 2, lock: 0.8 }, 'asphalt', 1000)
  feedback.update(car, 'asphalt', 1100, true)
  feedback.clear()
  assert.deepEqual(events, [7, 14, 26, 65, 0])
  for (const device of [
    {},
    {
      vibrate() {
        throw Error()
      },
    },
  ])
    hapticFeedback(device).update(car, 'asphalt', 1200, true)
})

test('new and partial profiles get driving defaults while saved choices survive reload', () => {
  for (const key of ['precision', 'handlingV2', 'earlyCalls', 'tyreFeedback']) {
    assert.equal(preferences()[key], true)
    assert.equal(preferences({ sound: false, livery: 2 })[key], true)
    assert.equal(preferences({ [key]: 'false' })[key], true)
    const saved = preferences({ [key]: false })
    assert.equal(saved[key], false)
    assert.deepEqual(preferences(JSON.parse(JSON.stringify(saved))), saved)
  }
})

test('flick shifts, speech, coaching and vibration stay opt-in and saved volumes are clamped', () => {
  for (const key of ['flickShift', 'voice', 'telemetry', 'haptics']) {
    assert.equal(preferences()[key], false)
    assert.equal(preferences({ [key]: true })[key], true)
    assert.equal(preferences({ [key]: 'yes' })[key], false)
  }
  assert.equal(preferences({ tyreVolume: -1 }).tyreVolume, 0)
  assert.equal(preferences({ voiceVolume: 3 }).voiceVolume, 1)
})

test('a fast precision pedal crossing passes through neutral without losing a second contact', () => {
  for (const leftHanded of [false, true]) {
    const settings = preferences({ precision: true, leftHanded })
    const boxes = padLayout(844, 390, settings)
    const input = touchInput(boxes, settings, 844)
    const driver = new Driver(settings)
    const point = ({ x, y, w, h }, fraction) => [x + w / 2, y + fraction * h]
    let time = 0
    function step(next) {
      if (next) driver.send('touch', next, time)
      time += tick * 1000
      const { gas, brake } = driver.sample(time)
      return [gas, brake]
    }
    assert.deepEqual(step(input.start(1, 'gas', ...point(boxes.gas, 0))), [1, 0])
    assert.deepEqual(step(input.start(2, 'brake', ...point(boxes.brake, 0.5))), [1, 0.5])
    assert.deepEqual(step(input.move(1, ...point(boxes.brake, 0))), [0, 0.5])
    assert.deepEqual(step(input.end(2)), [0, 0.5])
    assert.deepEqual(step(), [0, 1])
    assert.deepEqual(step(input.move(1, ...point(boxes.gas, 0))), [0, 0])
    assert.deepEqual(step(), [0.5, 0])
    assert.deepEqual(step(), [1, 0])
    assert.deepEqual(step(input.clear()), [0, 0])
    driver.clear()
    assert.deepEqual(driver.sample(time), idle())
  }
})

test('short fractional handbrake events latch peak pressure and release on the next tick', () => {
  const driver = new Driver(preferences())
  driver.send('touch', { hand: 0.25 }, 0)
  driver.send('touch', { hand: 0.15 }, 3)
  driver.send('touch', idle(), 6)
  assert.equal(driver.sample(8).hand, 0.25)
  assert.equal(driver.sample(16).hand, 0)
})

test('practice uses actual ramp, shift duration and direction guards with the clock running', () => {
  const { driver, car, advance } = practice(preferences({ mode: 'arrows', manual: true }))
  let t = 0
  function step(input) {
    if (input) driver.send('touch', input, t)
    t += 1000 * tick
    advance(t, tick)
  }
  step({ side: 1, shift: 1 })
  assert.equal(car.gear, 2)
  assert.equal(driver.value.side, 4.6 * tick)
  step({ side: 1, shift: 1 })
  assert.equal(car.gear, 2)
  for (let i = 2; i < 27; i++) step()
  assert.equal(driver.value.side, 1)
  step({ reverse: true, gas: 0.5 })
  assert.equal(car.reverse, false)
  for (let i = 0; i < 120; i++) step()
  assert.ok(car.u > 1)
  step({ reverse: true })
  assert.equal(car.reverse, false)
  step({ brake: 1 })
  for (let i = 0; i < 120; i++) step()
  assert.equal(car.u, 0)
  step({ reverse: true })
  assert.equal(car.reverse, true)
  step({ shift: 1 })
  assert.equal(car.gear, 1)
})
