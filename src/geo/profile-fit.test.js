import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { project, courseGeo } from '../drive.js'
import { decodeNetwork, prepareNetwork } from './network.js'
import { decodeTurini } from './terrain.js'
import { approach } from './m70.js'
import { planCourse } from '../graph/planner.js'
import { adaptive, metrics, fitProfile, verticalFrame } from './profile-fit.js'
import { sampleProfile } from './profile-raster.js'
import { refineOption } from './refinement.js'
import { captureLine } from '../graph/revision.js'
import { calibrate } from './references.js'
const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
await init({ module_or_path: wasm('@relate/relate-wasm/relate_bg.wasm') })
const profile = Array.from({ length: 41 }, (_, i) => ({ x: i * 2, y: 2 - Math.abs(i - 20) / 10, z: 0 }))
const geo = { points: profile, alt: 100 }
const band = { kind: 'ground', datum: verticalFrame, units: 'm' }
const observations = () => ({
  band,
  valid: new Uint8Array(41).fill(1),
  values: profile.map((p) => 100 + p.y),
})
const control = (index, kind = 'road') => ({
  index,
  kind,
  elevation: 100 + profile[index].y,
  confirmed: true,
  units: 'm',
  datum: verticalFrame,
})

test('known ridge controls, short and long gaps, top-of-canopy and datum mismatches', () => {
  const data = observations()
  data.values[10] = 128
  data.valid.fill(0, 23, 25)
  data.valid.fill(0, 29, 36)
  const controls = [control(0), control(20), control(40)]
  const result = fitProfile(geo, data, { controls })
  for (const c of controls) assert.ok(Math.abs(result.points[c.index].y + 100 - c.elevation) < 0.001)
  assert.ok(result.metrics.maxGrade <= 0.220001)
  assert.ok(result.points[10].y < 2)
  assert.ok(result.ranges.some((r) => r.method === 'interpolated' && r.first === 23))
  assert.ok(result.ranges.some((r) => r.method === 'standard' && r.first === 29))
  for (const override of [{ kind: 'surface' }, { kind: 'height' }, { units: 'ft' }, { datum: 'other' }])
    assert.equal(fitProfile(geo, { ...data, band: { ...band, ...override } }), null)
  assert.equal(fitProfile(geo, data, { controls: [{ ...control(4), datum: 'unknown' }] }), null)
  assert.equal(fitProfile(geo, { ...data, valid: new Uint8Array(41) }), null)
})

test('engineered intervals require confirmed controls and ignore ground between them', () => {
  for (const kind of ['deck', 'tunnel']) {
    const data = observations()
    data.values.fill(kind === 'deck' ? 70 : 130, 11, 20)
    const structures = [{ start: 10, end: 20, kind }]
    const controls = [control(10, kind), control(20, kind)]
    assert.equal(fitProfile(geo, data, { structures }), null)
    const r = fitProfile(geo, data, { structures, controls })
    for (let i = 10; i <= 20; i++) assert.ok(Math.abs(r.points[i].y - profile[i].y) < 0.001)
    assert.deepEqual(
      r.ranges.filter((x) => x.method === kind),
      [{ first: 10, last: 20, method: kind }],
    )
  }
  assert.throws(
    () => fitProfile(geo, observations(), { controls: [control(10), { ...control(11), elevation: 112 }] }),
    /Conflicting/,
  )
})

test('a tight return retains every original vertex and fractional visit anchor', () => {
  const points = [
    [0, 0],
    [4, 0],
    [7, 0],
    [8, 1],
    [8, 3],
    [6, 4],
    [3, 4],
    [0, 4],
  ].map(([x, z]) => ({ x, y: 0, z }))
  const next = adaptive({ points, sampleIndices: [0, 1, 2, 3, 4, 5, 5.5, 6, 7] })
  assert.ok(next.points.length > points.length)
  const [a, b] = next.sampleIndices.slice(5, 7)
  assert.ok(a < b)
  assert.equal(b, (a + next.sampleIndices[7]) / 2)
  assert.deepEqual(
    next.sampleIndices.filter((_, i) => i !== 6).map((i) => next.points[i]),
    points,
  )
})

test('M70 fit uses sparse fine blocks, preserves stationing, handles cancellation and freezes exactly', async (t) => {
  const blob = (file) => new Blob([readFileSync('public/geo/' + file)])
  const terrain = await decodeTurini(blob('turini.dem')),
    ways = await decodeNetwork(blob('roads.json.gz'))
  const [w, s, e, n] = approach
  const plan = planCourse(
    prepareNetwork(
      ways,
      [
        [w, s],
        [e, s],
        [e, n],
        [w, n],
      ],
      terrain,
    ),
    terrain,
    { surface: 'asphalt', elevation: 'uphill' },
  )
  const input = { ...plan, terrain, pack: { version: 'test' } }
  const controller = new AbortController(),
    signal = controller.signal
  const raster = wasm('@johnymontana/spatially-relate/raster.wasm')
  const start = performance.now()
  const course = await refineOption(input, signal, async (geo, grid) => {
    assert.equal(grid.tiles.size, 49)
    return sampleProfile(geo, grid, raster)
  })
  const { fit, frozen } = course
  assert.equal(fit.metrics.turns, 21)
  assert.ok(fit.metrics.jump < fit.standard.jump)
  assert.ok(fit.metrics.maxGrade <= 0.220001)
  assert.equal(fit.nativeM, null)
  assert.equal(fit.gridM, 1)
  const original = project(plan.route, true)
  assert.ok(frozen.points.length > original.points.length)
  assert.ok(Math.abs(fit.metrics.length - fit.standard.length) < 1)
  const measured = courseGeo(course)
  calibrate(course, { ...measured, sampleIndices: course.fitIndices })
  assert.equal(course.linear.visits.length, plan.visits.length)
  assert.equal(course.linear.anchors.at(-1)[1], fit.metrics.length)
  course.length = fit.metrics.length
  assert.deepEqual(await captureLine(course), frozen)
  const reverse = { ...course, route: course.route.toReversed(), facts: { reversed: true } }
  const back = courseGeo(reverse)
  assert.deepEqual(back.points.toReversed(), frozen.points)
  assert.deepEqual(await captureLine(reverse), frozen)
  assert.ok(Math.abs(metrics(back.points).descent - fit.metrics.climb) < 0.00001)
  t.diagnostic(
    JSON.stringify({
      ms: performance.now() - start,
      grade: fit.metrics.maxGrade,
      jump: fit.metrics.jump,
      points: frozen.points.length,
    }),
  )
  const unavailable = await refineOption({ ...input, terrain: { source: 'coarse' } }, signal)
  assert.equal(unavailable.frozen, undefined)
  assert.match(unavailable.fit.reason, /standard/)
  const failed = await refineOption(input, signal, async () => {
    throw Error('worker failed')
  })
  assert.equal(failed.route, input.route)
  assert.match(failed.fit.reason, /unavailable/)
  await assert.rejects(
    refineOption(input, signal, async () => controller.abort()),
    { name: 'AbortError' },
  )
})
