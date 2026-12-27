import assert from 'node:assert/strict'
import test from 'node:test'
import { template, evaluate } from '../scripts/phone-study.mjs'

test('study slots balance experience, order and builds within each phone class', () => {
  const lines = template().trim().split('\n').slice(1)
  assert.equal(lines.length, 72)
  assert.deepEqual(evaluate(template()), { decision: 'keep optional', missingRows: 72 })
  const first = lines.map((r) => r.split(',')).filter((r) => r[4] === '1' && r[6] === '1')
  assert.equal(new Set(first.map((r) => r[0])).size, 12)
  for (const device of new Set(first.map((r) => r[1]))) {
    const slots = first.filter((r) => r[1] === device)
    for (const index of [2, 3])
      assert.equal(new Set(slots.map((r) => [r[index], r[5]].join('/'))).size, 4)
  }
})

// Boundary values for the evaluator only. No study data ships with the game.
function fixture() {
  return template().trim().split('\n').map((s, i) => {
    if (!i) return s
    const cols = s.split(',').slice(0, 7)
    return [...cols, cols[5] === 'baseline' ? 2 : 1, 0.5, 2, 1, 0, 0, 50, 55, 60, 65, 79,
      ...(cols[6] === '3' ? [18, 0, 2] : ['', '', ''])].join(',')
  })
}

test('unmatched or invalid measurements cannot pass the rollout checks', () => {
  const lines = fixture()
  assert.equal(evaluate(lines.slice(0, -1).join('\n')).decision, 'keep optional')
  assert.throws(() => evaluate([...lines, lines[1]].join('\n')), /duplicate/)
  assert.throws(() => evaluate(lines.join('\n').replace(',79,', ',NaN,')), /Invalid/)
  assert.equal(evaluate(lines.join('\r\n')).decision, 'review for rollout')
  const slow = evaluate(lines.join('\n').replaceAll(',79,', ',80,'))
  assert.equal(slow.decision, 'keep optional')
  assert.equal(slow.results[0].checks.latency, false)
  assert.equal(slow.results[0].candidate.latencyP95Ms, 80)
  const stuck = evaluate(lines.join('\n').replace('opt-in,1,1,0.5,2,1,0,', 'opt-in,1,1,0.5,2,1,1,'))
  assert.equal(stuck.decision, 'keep optional')
  assert.equal(stuck.results[0].checks.interruption, false)
})
