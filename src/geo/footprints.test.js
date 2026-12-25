import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { joinFootprints, sectionLines } from './footprints.js'
import { associate, refineBuildings } from './proximity.js'

const bytes = (id) => readFile(new URL(import.meta.resolve(id)))
const wasm = {
  relateWasm: await bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: await bytes('@johnymontana/spatially-relate/spatial.wasm'),
}

test('section lines preserve bends and use shared vertices at 3D distance boundaries', () => {
  const geo = {
    lon: 7, lat: 44, sx: 80000, sz: 111111,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 4, z: 0 },
      { x: 3, y: 4, z: -4 },
      { x: 7, y: 4, z: -4 },
    ],
  }
  const lines = sectionLines(geo, [{ end: 5 / 13 }, { end: 1 }])
  const corner = [7 + 3 / geo.sx, 44]
  assert.deepEqual(lines, [
    { id: '0', coordinates: [[7, 44], corner] },
    { id: '1', coordinates: [corner, [corner[0], 44 + 4 / geo.sz], [7 + 7 / geo.sx, 44 + 4 / geo.sz]] },
  ])
})

test('the published WASM finds the long wall even with all corners and the centroid outside 100 m', async () => {
  const lines = [
    { id: '0', coordinates: [[7, 44], [7.0004, 44]] },
    { id: '1', coordinates: [[7.0004, 44], [7.0008, 44]] },
  ]
  const wall = (y) => [[6.998, y], [7.002, y], [7.002, y + 0.0008], [6.998, y + 0.0008]]
  const buildings = [
    { id: 'long', ring: wall(44.0007) },
    { id: 'outside', ring: wall(44.0011) },
  ]
  const result = await joinFootprints(lines, buildings, wasm)
  const matches = associate(buildings, lines.length, result)
  assert.equal(matches.length, 1)
  assert.equal(matches[0].id, 'long')
  assert.deepEqual(matches[0].near, [0, 1])
  // 0.0007 degrees of latitude at 44 N is about 77.78 m.
  for (const d of matches[0].distances) assert.ok(Math.abs(d - 77.78) < 0.05)
  assert.deepEqual(await joinFootprints(lines, buildings.slice(1), wasm), [])
})

test('an invalid or failed join falls back atomically, but a cancelled join never publishes', async (t) => {
  t.mock.method(console, 'warn', () => {})
  const abort = new AbortController()
  const pilot = { sections: [{ end: 1 }], buildings: [] }
  const buildings = [{ id: 'hotel' }]
  const row = { building: 'hotel', section: '0', distanceM: 15 }
  const run = (join) => refineBuildings(pilot, {}, buildings, abort.signal, join)
  for (const invalid of [row, { ...row, building: 'other' }, { ...row, section: '1' }, { ...row, distanceM: NaN }]) {
    assert.deepEqual(await run(() => [row, invalid]), { ...pilot, proximity: 'corners' })
  }
  const failed = await run(() => Promise.reject(new Error('Missing WASM')))
  assert.equal(failed.proximity, 'corners')
  assert.deepEqual(failed.buildings, [])
  const valid = await run(() => [row])
  assert.equal(valid.proximity, 'footprint')
  assert.deepEqual(valid.buildings[0].distances, [15])
  const pending = run(async () => [row])
  abort.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await assert.rejects(run(() => assert.fail('should not start')), { name: 'AbortError' })
  assert.deepEqual(pilot.buildings, [])
})
