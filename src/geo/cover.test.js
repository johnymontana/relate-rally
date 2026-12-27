import test from 'node:test'
import assert from 'node:assert/strict'
import { coverSample, gridHeight, measureCover, blocked, roofMask } from './cover.js'
import { occupied } from './buildings.js'
import { flipSection } from './references.js'
import { forestTrees } from '../summit.js'

const geo = { lon: 7, lat: 44, sx: 80100, sz: 111132 }
const point = (x, y) => [geo.lon + x / geo.sx, geo.lat + y / geo.sz]
const ring = (x, y, r) => [point(x - r, y - r), point(x + r, y - r), point(x + r, y + r), point(x - r, y + r)]
const pack = {
  seed: 49,
  bounds: [...point(-40, -40), ...point(40, 40)],
  heights: Array(20).fill('c'.repeat(10) + '0'.repeat(10)),
}
const samples = [
  { x: 0, z: 0, meters: 0 },
  { x: 0, z: -4, meters: 4 },
  { x: 0, z: 0, meters: 8 },
]
test('estimate forest from a stand, exclude roofs, and distinguish open, masked and unknown', () => {
  const at = (p, x = 0) => coverSample(p, ...point(x, 0))
  assert.equal(at(pack, -10).kind, 'forest')
  assert.equal(at(pack, 8).kind, 'open')
  assert.equal(at(pack, 100).kind, 'unknown')
  assert.equal(at({ ...pack, buildings: [{ ring: ring(-10, 0, 3) }] }, -10).kind, 'roof')
  const isolated = { ...pack, heights: ['000', '0p0', '000'] }
  assert.equal(at(isolated).kind, 'unknown')
  assert.equal(gridHeight({ ...pack, heights: ['?'] }, ...point(0, 0)), null)
  for (const kind of ['water', 'parking', 'entrance', 'open', 'structure']) {
    const area = { ...pack, coverZones: [{ kind, ring: ring(-10, 0, 3) }] }
    assert.equal(at(area, -10).kind, kind)
    assert.equal(blocked(area, ...point(-14, 0), 2), true)
  }
})
test('the summit roof filter retains courtyard openings and exact wall clearances on both passes', () => {
  const block = { id: 'block', ring: ring(0, 0, 12), holes: [ring(0, 0, 6)] }
  const area = { ...pack, buildings: [block] }
  const roof = roofMask(area, geo)
  for (const margin of [0, 1, 3])
    for (const x of [0, 6 - margin, 9, 12 + margin])
      for (const delta of [-5e-7, 0, 5e-7]) {
        const p = point(x + delta, 0)
        assert.equal(roof(...p, margin), occupied(area.buildings, ...p, margin))
      }
  const rows = [{ start: 0, end: 1 }]
  const fallback = structuredClone(rows)
  measureCover(area, geo, samples, rows, roof)
  // A duplicate key rejects indexing. Both passes must still see the roof.
  measureCover({ ...area, buildings: [block, block] }, geo, samples, fallback)
  assert.deepEqual(fallback, rows)
  assert.equal(rows[0].cover, 'open')
})

test('the two passes of a hairpin carry opposite tree sides and separate windows', () => {
  const rows = [
    { start: 0, end: 0.5 },
    { start: 0.5, end: 1 },
  ]
  measureCover(pack, geo, samples, rows)
  assert.deepEqual(
    rows.map((s) => s.treeSide),
    ['left', 'right'],
  )
  for (const s of rows) {
    assert.equal(s.cover, 'forest')
    assert.equal(s.canopyM, 12)
    assert.equal(s.validCover, 1)
    assert.equal(s.treeDensity, 0.5)
    assert.notEqual(flipSection(s).treeSide, s.treeSide)
    assert.deepEqual(flipSection(flipSection(s)), s)
  }
  const uncovered = [{ start: 0, end: 1 }]
  measureCover({ ...pack, heights: null }, geo, samples, uncovered)
  assert.equal(uncovered[0].cover, 'unknown')
  assert.equal(uncovered[0].validCover, 0)
})
test('regional fallback trees are reproducible and cannot block a marked entrance or a wide road', () => {
  const area = {
    ...pack,
    heights: null,
    coverZones: [
      { kind: 'forest', ring: ring(0, 0, 39) },
      { kind: 'entrance', ring: ring(15, 0, 6) },
    ],
  }
  const ground = (x, z) => ({ y: z * 0.01, d: Math.abs(x), width: 8 })
  const trees = forestTrees(area, geo, ground)
  assert.ok(trees.length > 0)
  assert.deepEqual(trees, forestTrees(structuredClone(area), geo, ground))
  for (const t of trees) {
    assert.equal(t.estimated, true)
    assert.ok(Math.abs(t.x) >= 8 + t.width / 2 + 1)
    assert.equal(blocked(area, ...point(t.x, -t.z), t.width / 2), false)
  }
})
