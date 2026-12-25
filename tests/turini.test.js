import assert from 'node:assert/strict'
import test from 'node:test'
import { capture, compare, evaluate } from '../scripts/turini-benchmark.mjs'

test('two offline plans reproduce all four approach cameras, the custom M70 and its surface boundaries', async (t) => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Benchmark requested a provider'))
  const { snapshot } = await capture()
  const other = await capture()
  assert.deepEqual(other.snapshot, snapshot)
  assert.deepEqual(compare(snapshot), { turini: 0, argent: 0, mairis: 0, moulinet: 0, m70: 0 })
  const altered = structuredClone(snapshot)
  altered.stages.moulinet.views[0].eye[0] += 1000
  assert.throws(() => compare(altered), /moulinet camera drift/)
  const moved = structuredClone(snapshot)
  moved.stages.m70.surfaces[0][1] += 100
  assert.throws(() => compare(moved), /changed surface/)
})

test('only surveyed widths and independent familiar drivers can pass the comparison', () => {
  const missing = evaluate([{ mapped: 5.5, surveyed: null, proxy: 5.6 }], [], ['m70'])
  assert.deepEqual(missing.width, { independent: 0, medianErrorM: null, passed: false })
  assert.equal(missing.stages.m70.passed, false)
  const rows = Array.from({ length: 10 }, (_, i) => ({
    driver: 'anonymous-' + i,
    stage: 'm70',
    familiar: true,
    preference: i < 7 ? 'pilot' : 'unsure',
    pilotRecognized: i < 6,
    controlRecognized: i < 3,
  }))
  const report = evaluate(
    [
      { mapped: 5.5, surveyed: 5.4 },
      { mapped: 5.5, surveyed: 5.8 },
    ],
    rows,
    ['m70', 'argent'],
  )
  assert.ok(Math.abs(report.width.medianErrorM - 0.2) < 1e-8)
  assert.deepEqual(report.stages.m70, {
    drivers: 10,
    preference: 0.7,
    pilot: 0.6,
    control: 0.3,
    passed: true,
  })
  assert.equal(report.stages.argent.passed, false)
  rows[9].familiar = false
  rows.push(rows[0])
  assert.equal(evaluate([], rows, ['m70']).stages.m70.passed, false)
})
