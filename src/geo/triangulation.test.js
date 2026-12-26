import test from 'node:test'
import assert from 'node:assert/strict'
import { pixel, triangulate, selectVisual } from './triangulation.js'

const camera = (x) => ({ eye: [x, 0, 10], look: [x, 0, 0], f: 800, cx: 640, cy: 360, controlled: true })
const left = { camera: camera(-2), uv: [800, 280] }
const right = { camera: camera(2), uv: [480, 280] }
test('independent pinhole picks recover 4 m by 2 m within 1 cm and agree with a held-out view', () => {
  const a = triangulate([left, right])
  const b = triangulate([
    { ...left, uv: [1120, 440] },
    { ...right, uv: [800, 440] },
  ])
  assert.ok(Math.abs(b.point[0] - a.point[0] - 4) < 0.01)
  assert.ok(Math.abs(a.point[1] - b.point[1] - 2) < 0.01)
  assert.ok(Math.abs(a.point[2]) < 0.01)
  const p = pixel(camera(0), a.point)
  assert.ok(Math.hypot(p[0] - 640, p[1] - 280) < 0.001)
  assert.equal(pixel(camera(0), [0, 0, 11]), null)
})
test('single, unscaled, low-parallax, malformed and inconsistent observations fail closed', () => {
  for (const picks of [
    [left],
    [left, left],
    [left, { ...right, camera: { ...right.camera, controlled: false } }],
    [left, { camera: camera(-1.4), uv: [752, 280] }],
    [left, { ...right, uv: [480, 310] }],
    [left, { ...right, uv: [Infinity, 0] }],
    [left, { ...right, uv: [-1, 0] }],
    [left, { ...right, uv: [900, 280] }],
  ])
    assert.equal(triangulate(picks), null)
})
test('visual study selects one physical key in both directions and rejects a withdrawn or missing model', () => {
  const baseline = Object.freeze([
    Object.freeze({ id: 'hotel', height: 13.6 }),
    Object.freeze({ id: 'annex' }),
  ])
  const c = {
    id: 'hotel',
    model: 'study-mesh',
    available: true,
    reviewed: true,
    withdrawn: false,
    surveyed: true,
    rightsCleared: true,
    withinBudget: true,
  }
  assert.deepEqual(selectVisual(baseline, c, true), ['study-mesh', null])
  assert.deepEqual(selectVisual(baseline.toReversed(), c, true), [null, 'study-mesh'])
  for (const partial of [
    { model: null },
    { withdrawn: true },
    { available: false },
    { surveyed: false },
    { rightsCleared: false },
    { reviewed: false },
    { withinBudget: false },
  ])
    assert.deepEqual(selectVisual(baseline, { ...c, ...partial }, true), [null, null])
  assert.deepEqual(selectVisual(baseline, c, false), [null, null])
  assert.deepEqual(selectVisual([baseline[0], baseline[0]], c, true), [null, null])
})
