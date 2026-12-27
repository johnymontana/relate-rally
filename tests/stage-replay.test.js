import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { replay, stages } from '../scripts/stage-replay.mjs'
import { StageClock } from '../src/stage-clock.js'

test('recorded Sport runs agree at every tick regardless of frame cadence', async (t) => {
  for await (const stage of stages()) {
    await t.test(stage.id, () => {
      const file = new URL('./fixtures/driving/' + stage.id + '.json', import.meta.url)
      const { summary, inputs } = JSON.parse(readFileSync(file, 'utf8'))
      const reference = []
      assert.deepEqual(replay(stage, inputs, 120, (row) => reference.push(row)), summary)
      for (const fps of [30, 60]) {
        const actual = replay(stage, inputs, fps, (row) => {
          const expected = reference[row[0] - 1]
          assert.ok(row.every(Number.isFinite))
          if (!expected || row.some((value, i) => value !== expected[i])) assert.deepEqual(row, expected)
        })
        assert.deepEqual(actual, summary)
      }
      if (stage.id === 'malmo') {
        // The initial 400 ms stall contributes only the last 250 ms.
        const first = []
        const probes = inputs.map((v,i) => i < 8 ? [i*10,1000,0] : v)
        replay(stage, probes, 60, (row) => { if (first.length < 30) first.push(row) }, 400)
        assert.deepEqual(first[0].slice(1, 4), probes[3].map((x) => x / 1000))
      }
    })
  }
})

test('split crossing and impact are both retained and raw sector time excludes charges', () => {
  const clock = new StageClock([10, 20])
  assert.ok(clock.step({ s: 10, impact: 1 }))
  clock.charge('reset', 12)
  clock.step({ s: 20, impact: 0 })
  clock.step({ s: 30, impact: 0 })
  assert.equal(clock.splits[0], 2 + 1 / 120)
  assert.equal(clock.splits[1], 5 + 2 / 120)
  assert.equal(clock.penalties.length, 2)
  assert.equal(clock.sectors.reduce((s, n) => s + n, 0) + 5, clock.total)
})
