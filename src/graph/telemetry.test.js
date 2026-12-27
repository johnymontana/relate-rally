import { readFile } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import init, { RelateDb } from '@relate/relate-wasm'
import { openStage } from './stage.js'
import { clearTelemetry, report } from './telemetry.js'

const wasm = new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))
await init({ module_or_path: await readFile(wasm) })

const course = {
  id: 'coach-stage',
  name: 'Practice',
  surface: 'asphalt',
  surfaceSpans: [
    { surface: 'asphalt', end: 1 / 3 },
    { surface: 'dirt', end: 1 },
  ],
  points: [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: -100 },
    { x: 100, y: 0, z: -100 },
    { x: 100, y: 0, z: -200 },
  ],
}
const controls = { telemetry: true, mode: 'pad', sensitivity: 1, abs: false }
const car = { u: 17, v: 0, s: 90, impact: 0, off: false }
const input = { brake: 0, gas: 0, side: 0, hand: 0 }
function sample(coach, state = {}, command = {}, ticks = 12) {
  for (let i = 0; i < ticks; i++) coach.sample({ ...car, ...state }, { ...input, ...command })
}

test('opt in explicitly, discard abandoned attempts and refuse stale or closed runs', async (t) => {
  const g = openStage(course)
  t.after(g.close)
  assert.equal(g.telemetry({}), null)
  assert.equal(g.telemetry({ telemetry: 'false' }), null)
  assert.equal(g.telemetry({ telemetry: false }), null)
  const aborted = g.telemetry(controls)
  sample(aborted)
  aborted.cancel()
  sample(aborted)
  const stale = g.telemetry(controls)
  sample(stale)
  await g.finish(19)
  assert.equal(await aborted.finish(19), null)
  await g.finish(19)
  assert.equal(await stale.finish(19), null)
  const closed = g.telemetry(controls)
  sample(closed)
  await g.finish(20)
  g.close()
  assert.equal(await closed.finish(20), null)
})

test('coaching batches one bounded graph write after timing and stores only selected setup fields', async (t) => {
  const g = openStage(course)
  t.after(g.close)
  const execute = t.mock.method(RelateDb.prototype, 'execute')
  const coach = g.telemetry({ ...controls, sensorReading: 12, livery: 2 })
  coach.device('touch')
  coach.device('gamepad')
  sample(coach, {}, {}, 120 * 60)
  assert.equal(execute.mock.callCount(), 0)
  await g.finish(60)
  execute.mock.resetCalls()
  const result = await coach.finish(60)
  assert.equal(execute.mock.callCount(), 2)
  const [write] = execute.mock.calls
  const params = JSON.parse(write.arguments[1])
  assert.equal(params.rows.length, 1)
  assert.equal(params.controls.device, 'mixed')
  assert.equal(params.controls.livery, 2)
  assert.ok(!('sensorReading' in params.controls))
  assert.equal(result.corners[0].count, 600)
  const erased = g.telemetry(controls)
  sample(erased)
  // No IndexedDB in Node. Even if deletion fails, an active collector stops.
  await assert.rejects(clearTelemetry())
  await g.finish(65)
  assert.equal(await erased.finish(65), null)
})

test('Arctic coaching separates an icy apex from both passes over its snowy approach', async (t) => {
  const g = openStage({
    ...course,
    surface: 'snow',
    surfaceSpans: [
      { surface: 'snow', end: 1 / 3 },
      { surface: 'ice', end: 1 },
    ],
  })
  t.after(g.close)
  const coach = g.telemetry({ ...controls, livery: 3 })
  sample(coach, { s: 99 })
  sample(coach, { s: 100, lock: 0.6 }, { brake: 1 })
  sample(coach, { s: 99 })
  await g.finish(20)
  const { recent, corners } = await coach.finish(20)
  assert.equal(recent[0].controls.livery, 3)
  assert.deepEqual(corners.map((c) => [c.surface, c.count, c.locks]), [
    ['ice', 1, 1],
    ['snow', 2, 0],
  ])
})

test('Cypher ranks trouble by note and exact surface, including reverse and one-tick hits', async (t) => {
  const previous = { seconds: 19, date: 0, splits: [5, 10] }
  const g = openStage(course, previous)
  t.after(g.close)
  const coach = g.telemetry(controls)
  sample(coach, { s: 200 })
  sample(coach, { s: 100, off: true }, { side: -1 }, 1)
  sample(coach, { s: 101, impact: 1 }, { side: -1 }, 11)
  sample(coach, { s: 102, impact: 0.8, off: true }, { side: 1 })
  coach.reset()
  sample(coach, { s: 99 }, { gas: 0.6, brake: 0.4 })
  sample(coach, { s: 15 })
  assert.equal(await g.finish(19, [7, 12]), false)
  const result = await coach.finish(19)
  assert.equal(result.saved, false, 'IndexedDB absent in Node')
  assert.equal(result.summary, '1 impact · 0.2 s off road · 1 correction')
  const [top] = result.corners
  assert.equal(top.near, true)
  assert.equal(top.direction, 'right')
  assert.equal(top.grade, 2)
  assert.equal(top.meters, 100)
  assert.equal(top.surface, 'dirt')
  assert.equal(top.count, 2)
  assert.equal(top.hitAt, 101)
  assert.equal(top.resets, 1)
  assert.equal(top.impacts, 1)
  const entry = result.corners.find((c) => c.near && c.surface === 'asphalt')
  assert.equal(entry.brakeAt, 1)
  assert.equal(entry.overlap, 1)
  assert.equal(entry.brake, 0.4)
  assert.equal(entry.throttle, 0.6)
  assert.equal(entry.speed, 17)
  assert.equal(result.corners.find((c) => c.direction === 'left').meters, 200)
  assert.equal(result.corners.filter((c) => !c.near).length, 1)
  assert.equal(await coach.finish(19), null)
  assert.deepEqual(g.bestSplits, previous.splits)
  assert.deepEqual(g.profile(), { turns: 2, climb: 0, descent: 0 })

  // The previous analysis transaction left no coaching nodes in the graph.
  const retry = g.telemetry(controls)
  sample(retry, { s: 200 }, {}, 1200)
  await g.finish(19)
  const result2 = await retry.finish(19)
  assert.equal(result2.corners.length, 1)
  assert.equal(result2.corners[0].count, 100)
  assert.equal(result2.corners[0].impacts, 0)

  const mixed = g.telemetry(controls)
  sample(mixed, { s: 70 }, { brake: 0.6 })
  sample(mixed, { s: 101, off: true }, { brake: 0.1 }, 60)
  await g.finish(22)
  const crossing = await mixed.finish(22)
  assert.equal(crossing.corners[0].surface, 'dirt')
  assert.equal(crossing.corners[0].brakeAt, 30, 'retain the braking point before the surface changed')
  assert.doesNotMatch(crossing.advice, /braking earlier/)
})

test('recommendations distinguish loss of control from deliberate slide and pedal overlap', async (t) => {
  const g = openStage(course)
  t.after(g.close)
  async function advice(state, command, ticks = 60) {
    const coach = g.telemetry({ ...controls, units: 'mi' })
    sample(coach, state, command, ticks)
    await g.finish(23)
    return (await coach.finish(23)).advice
  }
  assert.match(await advice({ lock: 0.9 }, { brake: 1 }), /328 ft.*locked.*ABS/)
  assert.match(await advice({ spinSlip: 0.9 }, { gas: 1 }), /Wheelspin.*throttle/)
  assert.match(await advice({ off: true }, { brake: 0.5 }), /braking earlier/)
  assert.match(await advice({ off: true, slip: 0.9 }, { hand: 1 }), /handbrake sooner/)
  assert.match(await advice({ slip: 0.9 }, { hand: 1, gas: 0.6, brake: 0.25 }), /Repeat your line/)
  const coach = g.telemetry(controls)
  for (const side of [1, -0.1, -0.4, 0.6, -0.9]) sample(coach, {}, { side })
  await g.finish(24)
  assert.match((await coach.finish(24)).advice, /3 steering reversals.*lower sensitivity/)
})

test('same-stage reports compare the quickest recent setup and locate repeated misses', () => {
  const trouble = {
    key: 2,
    near: true,
    direction: 'left',
    grade: 2,
    meters: 200,
    surface: 'dirt',
    impacts: 1,
    hitAt: 210,
    corrections: 1,
    resets: 0,
    off: 1,
    brakeAt: 5,
  }
  const current = { seconds: 23, controls, corners: [trouble] }
  const earlier = {
    seconds: 21,
    controls: { mode: 'tilt', sensitivity: 1.2 },
    corners: [{ ...trouble, impacts: 0, hitAt: undefined, off: 0, brakeAt: 35 }],
  }
  const other = { ...current, corners: [{ ...trouble, hitAt: 188 }] }
  const result = report(current, [earlier, other])
  assert.match(result.comparison, /2.00 s slower.*tilt at 120%/)
  assert.match(result.advice, /Repeated impact.*35 m before the apex/)
  assert.equal(result.saved, true)
  assert.deepEqual(
    result.recent.map((r) => r.controls.mode),
    ['pad', 'pad', 'tilt'],
  )
  assert.equal(report(current, Array(12).fill(earlier)).recent.length, 8)
  other.corners[0].key = 3
  assert.doesNotMatch(report(current, [other]).advice, /Repeated impact/)
  assert.equal(report(current, []).comparison, '')
  assert.equal(report(current, null).saved, false)
})

test('brake onset precedes both the normal approach and an intervening surface change', async (t) => {
  const g = openStage({
    ...course,
    id: 'long-approach',
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: -200 },
      { x: 100, y: 0, z: -200 },
    ],
  })
  t.after(g.close)
  for (const release of [90, 30, 119]) {
    const coach = g.telemetry(controls)
    for (let s = 0; s <= 300; s++) {
      sample(coach, { s }, { brake: s >= 80 && s < 200 - release ? 0.6 : 0 }, 1)
    }
    await g.finish(30)
    const turn = (await coach.finish(30)).corners.find((c) => c.near)
    assert.equal(turn.brakeAt, 120)
    assert.equal(turn.surface, 'dirt')
    assert.ok(!turn.sequence)
  }
})

test('stale braking cannot leak through a reset or reverse and linked approaches are marked', async (t) => {
  const g = openStage({ ...course, id: 'approach-reset' })
  t.after(g.close)
  const coach = g.telemetry(controls)
  sample(coach, { s: 30 }, { brake: 0.5 })
  coach.reset()
  sample(coach, { s: 25, u: -4, reverse: true }, { brake: 1 })
  sample(coach, { s: 50 })
  sample(coach, { s: 80 }, { brake: 0.5 })
  sample(coach, { s: 150 }, { brake: 0.5 })
  sample(coach, { s: 170 })
  await g.finish(30)
  const { corners } = await coach.finish(30)
  assert.equal(corners.find((c) => c.call === 0).brakeAt, 20)
  assert.equal(corners.find((c) => c.call === 1).sequence, true)
})

test('opposite lock accompanying rear slip is a catch and explicit hit events match scoring', async (t) => {
  const g = openStage({ ...course, id: 'catch-test' })
  t.after(g.close)
  const coach = g.telemetry(controls)
  sample(coach, {}, { side: 1 })
  for (const side of [-1, 1, -1]) {
    sample(coach, { yaw: -side * 0.5, rear: { angle: -side * 0.2 } }, { side })
  }
  coach.sample({ ...car, impact: 0.9 }, input, false)
  await g.finish(31)
  const result = await coach.finish(31)
  assert.equal(result.corners[0].catches, 3)
  assert.equal(result.corners[0].impacts, 0)
  assert.equal(result.corners[0].corrections, 0)
  assert.match(result.advice, /opposite lock/)
})
