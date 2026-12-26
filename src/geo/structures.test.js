import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { Scene } from 'three'
import { decodeTurini, sampleHeight } from './terrain.js'
import { decodeNetwork, prepareNetwork } from './network.js'
import { pinned } from './region.js'
import { refineOption } from './refinement.js'
import { sampleProfile } from './profile-raster.js'
import { calibrate } from './references.js'
import { planCourse } from '../graph/planner.js'
import { openStage } from '../graph/stage.js'
import { courseFacts, reverseFacts } from '../graph/facts.js'
import { reverseSurfaces } from '../graph/course.js'
import { Drive, Road, courseGeo } from '../drive.js'
import { earth } from './ground.js'
import { controlledLine, prepareStructures, reviewed } from './structures.js'
import { structureFrame, structuresScene } from '../structures.js'

const file = (n) => new Blob([readFileSync(new URL('../../public/geo/' + n, import.meta.url))])
const close = (a, b, tolerance = 1e-6) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b)
function replay(road, s) {
  const driver = new Drive(road)
  driver.reset(s)
  driver.u = 12
  for (let i = 0; i < 280; i++) driver.step({ gas: 0.45, steer: i < 40 ? 0.04 : -0.04 }, 1 / 120)
  return [driver.s, driver.d, driver.heading, driver.u]
}
test('real D2566 bridge and tunnel use anchored grades, final visits, saved geometry and the same physical limits in reverse', async (t) => {
  await init({
    module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
  })
  const terrain = await decodeTurini(file('turini.dem'))
  const ways = await decodeNetwork(file('roads.json.gz'))
  const ring = [
    [7.41, 43.9528],
    [7.41, 43.964],
    [7.416, 43.964],
    [7.416, 43.9528],
  ]
  const course = {
    ...planCourse(prepareNetwork(ways, ring, terrain), terrain, { surface: 'asphalt', elevation: 'uphill' }),
    pack: pinned,
    id: 'moulinet',
    terrain,
  }
  assert.equal(await prepareStructures({ ...course, pack: null }).then((c) => c.frozen), undefined)
  for (const s of reviewed) for (const e of s.ends) close(sampleHeight(terrain, ...e), e[2], 0.01)
  const bytes = readFileSync(new URL(import.meta.resolve('@johnymontana/spatially-relate/raster.wasm')))
  const fitted = await refineOption(course, new AbortController().signal, (geo, grid) =>
    sampleProfile(geo, grid, bytes),
  )
  const option = await prepareStructures(fitted)
  assert.ok(option.fit.metrics, option.fit.reason)
  assert.equal(option.fit.ranges.at(-1).last, option.frozen.points.length - 1)
  assert.ok(option.fit.ranges.some((r) => r.method === 'tunnel'))
  assert.ok(option.fit.ranges.some((r) => r.method === 'bridge'))
  const c = await prepareStructures(course)
  const geo = { ...courseGeo(c), sampleIndices: c.fitIndices }
  calibrate(c, geo)
  c.facts = courseFacts(c, geo, null)
  c.length = c.facts.length
  const stage = openStage({ ...c, points: geo.points })
  t.after(() => stage.close())
  const reverse = {
    ...c,
    route: c.route.toReversed(),
    facts: reverseFacts(structuredClone(c.facts)),
    surfaceSpans: reverseSurfaces(c.surfaceSpans),
  }
  const back = openStage({ ...reverse, points: courseGeo(reverse).points })
  t.after(() => back.close())
  const road = new Road(stage, 'asphalt'),
    returnRoad = new Road(back, 'asphalt')
  const land = earth(road, c, geo)
  const [tunnel, deck] = stage.geography.structures
  close(c.length, 1858.456, 0.01)
  assert.equal(tunnel.kind, 'tunnel')
  assert.equal(deck.kind, 'bridge')
  assert.equal(deck.clearance, null)
  assert.equal(stage.geographic.crossings().length, 1)
  assert.equal(stage.geographic.crossings()[0].water, reviewed[0].lower)
  assert.equal(stage.geography.bridgeViews.length, 0, 'no sighting inferred from a crossing')
  assert.equal(stage.geographic.provenance(176, 'crossing')[0].source, 'crossingSurvey')
  for (const s of [deck, tunnel]) {
    const opposite = back.geography.structures.find((r) => r.id === s.id)
    close(opposite.start, c.length - s.end)
    close(opposite.end, c.length - s.start)
    const [low, high] = reviewed.find((r) => r.id === s.id).ends.toReversed()
    close(geo.alt + road.at(s.start).y, low[2])
    close(geo.alt + road.at(s.end).y, high[2])
    for (let m = s.start; m <= s.end; m += 0.5) {
      const p = road.at(m),
        q = returnRoad.at(c.length - m)
      close(p.y + geo.alt, low[2] + ((high[2] - low[2]) * (m - s.start)) / (s.end - s.start))
      for (const axis of ['x', 'y', 'z']) close(p[axis], q[axis])
      const edge = structureFrame(road, m),
        r = structureFrame(returnRoad, c.length - m)
      close(edge.left, -r.right)
      close(edge.right, -r.left)
      close(edge.right, p.right + p.wall + 1.14)
      const right = road.point(m, edge.right),
        left = returnRoad.point(c.length - m, r.left)
      for (const axis of ['x', 'y', 'z']) close(right[axis], left[axis])
      assert.equal(land.mask.hit(right, 0, right, null).kind, 'structure')
      // Reconstruct the diagonal triangles at both real terrain LODs.
      for (const step of [2, 2.4])
        for (const offset of [-p.left, 0, p.right]) {
          const { x, z, y } = road.point(m, offset)
          const i = Math.floor(x / step),
            j = Math.floor(z / step)
          const u = x / step - i,
            v = z / step - j
          const h = (a, b) => land.ground((i + a) * step, (j + b) * step).y
          const height =
            u + v <= 1
              ? h(0, 0) * (1 - u - v) + h(1, 0) * u + h(0, 1) * v
              : h(1, 1) * (u + v - 1) + h(1, 0) * (1 - v) + h(0, 1) * (1 - u)
          assert.ok(height < y, 'terrain overlap ' + [s.kind, m, step, offset, height, y])
        }
    }
    for (const side of [-1, 1]) {
      const car = new Drive(road)
      car.reset((s.start + s.end) / 2)
      car.d = side * 10
      car.step({}, 1 / 120)
      const f = structureFrame(road, car.s)
      close(car.d, (side < 0 ? f.left : f.right) - side * 1.18)
    }
    const expected = replay(road, s.start - 2)
    const mesh = structuresScene(new Scene(), road, land)
    assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite))
    mesh.visible = false
    assert.deepEqual(replay(road, s.start - 2), expected)
  }
  const mid = road.at((deck.start + deck.end) / 2)
  assert.ok(mid.y - land.ground(mid.x, mid.z).y > 10)
})

function short(kind = 'bridge', overrides = {}) {
  const points = Array.from({ length: 101 }, (_, i) => ({ x: 0, y: 0, z: -i }))
  const geo = { lon: 0, lat: 0, alt: 100, sx: 1, sz: 1, points, sampleIndices: [0, 100] }
  const course = {
    visits: [{ way: 1, first: 0, last: 1, from: 0, to: 1 }],
    route: [
      [0, 0],
      [0, 100],
    ],
  }
  const record = {
    id: 'short',
    kind,
    way: 1,
    from: 0.482,
    to: 0.518,
    ends: [
      [0, 48.2, 100.1],
      [0, 51.8, 100.1],
    ],
    ...overrides,
  }
  return controlledLine(course, geo, [record])
}
test('short flagged spans have exact boundaries and preserve distant samples, fords and culverts stay at grade', () => {
  const { points, structures, sampleIndices } = short()
  assert.equal(points.length, 103)
  close(points[49].y, 0.1)
  assert.equal(points[0].y, 0)
  assert.equal(points.at(-1).y, 0)
  assert.deepEqual(sampleIndices, [0, 102])
  assert.ok(structures[0].end - structures[0].start < 0.04)
  for (const kind of ['ford', 'culvert']) assert.ok(short(kind).points.every((p) => p.y === 0))
})
test('conflicting and missing controls leave warnings without geometry or cues', () => {
  for (const r of [
    { conflict: true },
    { ambiguous: true },
    { ends: null },
    {
      ends: [
        [0, 48, 100],
        [0, 52, null],
      ],
    },
    {
      ends: [
        [0, 48, 100],
        [0, 52, 102],
      ],
    },
  ]) {
    const result = short('bridge', r)
    assert.ok(result.warnings.length)
    assert.equal(result.structures, undefined)
    assert.equal(result.points, undefined)
  }
})
test('a crossing in plan leaves a traversable lower road below the modelled flyover', () => {
  const points = [
    { x: -40, y: 10, z: 0 },
    { x: 40, y: 10, z: 0 },
    { x: 40, y: 0, z: 40 },
    { x: 0, y: 0, z: 40 },
    { x: 0, y: 0, z: -40 },
  ]
  const length = 200 + Math.hypot(40, 10)
  const road = new Road(
    {
      points,
      length,
      geography: { structures: [{ kind: 'bridge', id: 'deck', start: 24, end: 56, lower: 'road' }] },
    },
    'asphalt',
  )
  const land = earth(
    road,
    { terrain: { bounds: [-80, -80, 80, 80], width: 2, height: 2, data: new Float32Array(4) } },
    { lon: 0, lat: 0, sx: 1, sz: 1, alt: 0 },
  )
  assert.ok(land.ground(0, 0).y < 0)
  const lower = length - 40
  close(road.at(lower).y, 0)
  close(road.at(40).y, 10)
  const car = new Drive(road)
  car.reset(lower - 10)
  car.u = 14
  for (let i = 0; i < 180; i++) car.step({ gas: 0.4 }, 1 / 120)
  assert.ok(car.s > lower)
  assert.equal(car.impact, 0)
})
