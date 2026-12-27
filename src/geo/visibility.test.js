import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { evaluateViews } from './visibility.js'

const binary = await readFile(new URL(import.meta.resolve('@johnymontana/spatially-relate/raster.wasm')))
const geo = {
  sx: 1,
  sz: 1,
  lon: 0,
  lat: 0,
  alt: 0,
  points: Array.from({ length: 41 }, (_, i) => ({ x: i * 2 - 70, z: 0, y: 0 })),
}
const grid = { x: 0, y: 0, target: 'hotel', source: 'fixture', data: new Float32Array(129 * 129) }
const hotel = {
  id: 'hotel',
  ring: [
    [12, -10],
    [24, -10],
    [24, 10],
    [12, 10],
  ],
  height: 10,
}

test('a ridge or uncertain wall changes the approach on a full rebuild and never leaves a stale clear sight line', async () => {
  const ridge = grid.data.slice()
  for (let i = 0; i < 129; i++) ridge[i * 129 + 65] = 32
  const ridgeViews = await evaluateViews(geo, [hotel], { ...grid, data: ridge }, binary)
  assert.ok(ridgeViews.views.some((v) => v.state === 'blocked' && v.reason === 'terrain'))
  const wall = {
    id: 'screen',
    ring: [
      [1, -15],
      [3, -15],
      [3, 15],
      [1, 15],
    ],
    height: 21,
  }
  const uncertain = await evaluateViews(geo, [hotel, wall], grid, binary)
  assert.ok(uncertain.views.some((v) => v.state === 'unknown' && v.blocker === wall.id))
  assert.ok(uncertain.views.every((v) => v.state !== 'visible' || v.start > 0.8))
  const opened = await evaluateViews(geo, [hotel], grid, binary)
  assert.equal(opened.views.length, 1)
  assert.equal(opened.views[0].direction, 1)
  assert.equal(opened.views[0].state, 'visible')
  assert.ok(opened.views[0].end - opened.views[0].start > 0.8)
  assert.deepEqual(await evaluateViews(geo, [wall, hotel], grid, binary), uncertain)
})

test('a section cut within one micrometre of another observer preserves both sight samples', async () => {
  const points = geo.points.slice()
  points.splice(11, 0, { ...points[10], x: points[10].x + 1e-7 })
  const { views } = await evaluateViews({ ...geo, points }, [hotel], grid, binary)
  assert.equal(views.length, 1)
  assert.equal(views[0].state, 'visible')
  assert.ok(views[0].end - views[0].start > 0.8)
})

test('a broad downhill sector can be seen without a named place, an occluded or flat sector cannot', async () => {
  const slope = grid.data.slice()
  for (let i = 0; i < slope.length; i++) slope[i] = -((i % 129) - 64) * 0.4
  const hillside = { ...geo, points: geo.points.map((p) => ({ ...p, y: -p.x * 0.2 })) }
  const { outlooks, views } = await evaluateViews(
    hillside,
    [],
    { ...grid, data: slope, target: undefined },
    binary,
  )
  assert.deepEqual(views, [])
  assert.ok(outlooks.some((v) => v.direction === 1 && v.method === 'DEM only' && v.evidence === 'model'))
  assert.ok(outlooks.every((v) => v.direction === 1))
  assert.deepEqual((await evaluateViews(geo, [], grid, binary)).outlooks, [])
  for (let i = 0; i < 129; i++) slope[i * 129 + 75] = 60
  assert.deepEqual((await evaluateViews(hillside, [], { ...grid, data: slope }, binary)).outlooks, [])
})
