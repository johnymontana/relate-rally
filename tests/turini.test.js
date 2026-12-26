import assert from 'node:assert/strict'
import test from 'node:test'
import { blankPanel, blankSurvey, survey, widthScore } from '../scripts/m70-study.mjs'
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

test('legacy M70 aggregates remain available but cannot verify complete panels', () => {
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
      { station: 25, mapped: 5.5, surveyed: 5.4 },
      { station: 75, mapped: 5.5, surveyed: 5.8 },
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
    passed: false,
  })
  assert.equal(report.stages.argent.passed, false)
  rows[9].familiar = false
  rows.push(rows[0])
  assert.equal(evaluate([], rows, ['m70']).stages.m70.passed, false)
})

test('the survey template hides expected widths and rejects substituted or repeated stations', () => {
  const blank = blankSurvey()
  assert.equal(blank.trim().split('\n').length, 21)
  assert.ok(!blank.includes('mapped_width') && !blank.includes('proxy'))
  const [header, ...rows] = blank.trim().split('\n')
  const first = header + '\n' + rows[0]
  assert.equal(widthScore(survey(first + '5.5')).passed, false)
  assert.throws(() => survey(first + '5.4\n' + rows[0] + '5.4'), /duplicate/)
  assert.throws(() => survey(first.replace('25,', '26,')), /Invalid/)
  assert.throws(() => survey(first.replace('7.3841871', '7.39')), /moved/)
  assert.throws(() => survey(first + '0'), /positive/)
  assert.throws(() => survey(first + '5,4'), /Invalid/)
  const filled = (m) => survey([header, ...rows.slice().reverse().map((line) => line + m)].join('\r\n'))
  assert.equal(widthScore(filled(5.99)).passed, true)
  assert.equal(widthScore(filled(6)).passed, false)
  assert.equal(widthScore(filled(5.5).slice(1)).passed, false)
})

function trial() {
  const study = 'synthetic'
  const key = blankPanel(study).views.map(({ count }, i) => ({
    count,
    i: i % 6,
    reverse: i >= 6,
    enhanced: i % 2 ? 'left' : 'right',
  }))
  const panels = Array.from({ length: 10 }, (_, i) => ({
    study,
    driver: 'private-' + i,
    familiar: true,
    views: key.map(({ count, enhanced, reverse }) => ({
      count,
      preference: i < 7 ? enhanced : 'unsure',
      leftRecognized: !reverse && enhanced === 'left',
      rightRecognized: !reverse && enhanced === 'right',
    })).reverse(),
  }))
  const score = () => evaluate([], panels, ['m70'], { study, key }).stages.m70
  return { score, key, panels }
}

test('keyed study uses both sides, separates directions and retains unsure votes', () => {
  const { score, panels } = trial()
  const stats = score()
  assert.equal(stats.passed, true)
  assert.equal(stats.drivers, 10)
  assert.equal(stats.preference, 0.7)
  assert.equal(stats.pilot, 0.5)
  assert.deepEqual(stats.uphill, { preference: 0.7, pilot: 1, control: 0 })
  assert.deepEqual(stats.downhill, { preference: 0.7, pilot: 0, control: 0 })
  assert.ok(!JSON.stringify(stats).includes('private-'))
  panels[0].views[0].preference = 'unsure'
  assert.equal(score().passed, false)
  panels[0].views[0].preference = 'left'
  for (const panel of panels) for (const r of panel.views) r.leftRecognized = r.rightRecognized = true
  assert.equal(score().preference, 0.7)
  assert.equal(score().passed, false)
})

test('incomplete or unfamiliar drivers do not qualify, and keys and votes must agree', () => {
  const { score, panels, key } = trial()
  const panel = panels[9]
  assert.throws(() => evaluate([], panels, ['m70']), /study-key/)
  panel.familiar = false
  assert.equal(score().passed, false)
  panel.familiar = true
  const missing = panel.views.pop()
  assert.equal(score().incomplete, 1)
  assert.equal(score().passed, false)
  panel.views.push({ ...missing, rightRecognized: null })
  assert.equal(score().passed, false)
  panel.views.push(missing)
  assert.throws(score, /duplicate view/)
  panel.views.pop()
  panel.driver = ' private-0 '
  assert.throws(score, /Duplicate driver/)
  panel.study = 'other'
  assert.throws(score, /different study/)
  key[1].i = key[0].i
  assert.throws(score, /Repeated pose/)
})
