import { readFile } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import init, { RelateDb } from '@relate/relate-wasm'
import { openStage } from './stage.js'
import { record } from './storage.js'

const wasm = new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))
await init({ module_or_path: await readFile(wasm) })

const stage = {
  id: 'mountain', name: "L'Épingle", surface: 'asphalt',
  points: [
    { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -100 },
    { x: 100, y: 0, z: -100 }, { x: 100, y: 0, z: -200 },
  ],
}

test('Cypher path drives the road, timing gates and reversible pace notes', t => {
  const g = openStage(stage)
  t.after(g.close)
  assert.deepEqual(g.points, stage.points)
  assert.equal(g.length, 300)
  assert.deepEqual(g.profile(), { turns: 2, climb: 0, descent: 0 })
  assert.deepEqual(g.splits, [100, 200])
  const execute = t.mock.method(RelateDb.prototype, 'execute')
  assert.deepEqual(g.noteAt(0), { direction: 'right', grade: 2, distance: 100 })
  assert.deepEqual(g.noteAt(100.01, true), { direction: 'left', grade: 2, distance: 200 - 100.01 })
  assert.deepEqual(g.noteAt(35), { direction: 'right', grade: 2, distance: 65 })
  assert.deepEqual(g.noteAt(101, true), { direction: 'left', grade: 2, distance: 99 })
  assert.equal(execute.mock.callCount(), 2, 'displaying both calls again uses cached intervals')
  assert.deepEqual(g.noteAt(100), { direction: 'left', grade: 2, distance: 100 })
  assert.deepEqual(g.noteAt(200, true), { direction: 'finish', grade: 0, distance: 100 })
  assert.deepEqual(g.noteAt(310), { direction: 'finish', grade: 0, distance: 0 })
  assert.deepEqual(g.noteAt(100, true), { direction: 'left', grade: 2, distance: 100 })
  assert.equal(g.noteAt(-5).direction, 'right')
})

test('the best run retains its own cumulative splits when the stage reopens', async t => {
  const g = openStage(stage)
  t.after(g.close)
  assert.equal(g.best, null)
  await assert.rejects(g.finish(Infinity), /Invalid/)
  assert.equal(await g.finish(41), true)
  assert.equal(g.bestSplits, null)
  assert.equal(await g.finish(39.51, [14, 26]), true)
  assert.equal(await g.finish(45, [10, 29]), false)
  assert.equal(g.best, 39.51)
  assert.deepEqual(g.bestSplits, [14, 26])
  const reopened = openStage(stage, await record(stage.id))
  t.after(reopened.close)
  assert.equal(reopened.best, 39.51)
  assert.deepEqual(reopened.bestSplits, [14, 26])
  assert.equal(await reopened.finish(39.51), false)
})

test('dense bends produce one call each, retaining the full 3D path', t => {
  const points = stage.points.slice(1).flatMap((b, i) => {
    const a = stage.points[i]
    return Array.from({ length: 100 }, (_, n) => ({
      x: a.x + n * (b.x - a.x) / 100,
      y: i * 100 + n,
      z: a.z + n * (b.z - a.z) / 100,
    }))
  })
  const g = openStage({ ...stage, points })
  t.after(g.close)
  assert.deepEqual(g.points, points)
  assert.deepEqual(g.profile(), { turns: 2, climb: 299, descent: 0 })
  assert.ok(Math.abs(g.length - 299 * Math.SQRT2) < 1e-8)
  assert.equal(g.noteAt(0).direction, 'right')
  assert.equal(g.noteAt(142).direction, 'left')
  assert.equal(g.noteAt(283).direction, 'finish')
})

test('rejects malformed and zero-length stages before allocating the database', () => {
  for (const points of [[], [stage.points[0], stage.points[0]], [stage.points[0], { x: NaN, y: 1, z: 4 }]]) {
    assert.throws(() => openStage({ ...stage, points }))
  }
})

test('surface transitions survive the stage graph and single-surface stages remain compatible', t => {
  const surfaceSpans = [
    { surface: 'asphalt', end: 0.375 },
    { surface: 'gravel', end: 0.625 },
    { surface: 'dirt', end: 1 },
  ]
  const mixed = openStage({ ...stage, surfaceSpans })
  t.after(mixed.close)
  assert.deepEqual(mixed.surfaceSpans, surfaceSpans)
  const single = openStage(stage)
  t.after(single.close)
  assert.deepEqual(single.surfaceSpans, [{ surface: 'asphalt', end: 1 }])
})
