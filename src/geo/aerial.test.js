import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openSpatial } from '@johnymontana/spatially-relate'
import { planAerial, readTiles, rangeStore } from './aerial.js'
import { corridorTiles } from './corridor.js'
import index from './aerial-index.json' with { type: 'json' }
import { project } from '../drive.js'
import { decodeNetwork, prepareNetwork } from './network.js'
import { decodeTurini } from './terrain.js'
import { approach } from './m70.js'
import { planCourse } from '../graph/planner.js'
const data = readFileSync('public/geo/m70-ortho.bin')
const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
const open = () =>
  openSpatial({
    relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
    spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
    ontology: false,
  })
const file = (name) => new Blob([readFileSync('public/geo/' + name)])
const options = (request) => ({ signal: new AbortController().signal, limit: 1024 * 1024, request })
function reply(headers, extra = {}, bytes = data) {
  const [start, end] = headers.Range.slice(6).split('-').map(Number)
  return new Response(bytes.subarray(start, end + 1), {
    status: 206,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + data.length, ...extra },
  })
}

test('real M70 selects a smaller footprint and each range is read once across folded visits', async (t) => {
  const db = await open()
  t.after(() => db.close())
  const [w, s, e, n] = approach
  const terrain = await decodeTurini(file('turini.dem'))
  const network = prepareNetwork(
    await decodeNetwork(file('roads.json.gz')),
    [
      [w, s],
      [w, n],
      [e, n],
      [e, s],
    ],
    terrain,
  )
  const geo = project(planCourse(network, terrain, { surface: 'asphalt', elevation: 'uphill' }).route)
  const ids = corridorTiles(db, geo)
  const plan = planAerial([...ids, ...ids], rangeStore())
  assert.deepEqual(ids, corridorTiles(db, { ...geo, points: geo.points.toReversed() }))
  assert.ok(ids.length > 2 && ids.length < index.tiles.length)
  assert.equal(plan.tiles.length, ids.length)
  const unique = new Set()
  let cold = 0
  const request = async (_, { headers }) => {
    assert.ok(!unique.has(headers.Range))
    unique.add(headers.Range)
    const res = reply(headers)
    cold += (await res.clone().arrayBuffer()).byteLength
    return res
  }
  assert.equal((await readTiles(plan, options(request))).size, ids.length)
  assert.equal(cold, plan.transfer)
  assert.ok(cold < data.length)
  const warm = planAerial(ids, plan.cache)
  await readTiles(warm, options(request))
  assert.equal(warm.transfer, 0)
  assert.equal(warm.hits, ids.length)
  t.diagnostic(
    JSON.stringify({
      tiles: ids.length,
      whole: index.tiles.length,
      ranges: unique.size,
      cold,
      warm: warm.transfer,
      decodedPeak: plan.decoded,
      texture: plan.texture,
    }),
  )
})

test('a narrow corridor skips unrelated tiles and a folded hairpin selects each cell once', async (t) => {
  const db = await open()
  t.after(() => db.close())
  const geo = {
    lon: 0,
    lat: 0,
    sx: 1,
    sz: 1,
    points: [
      [10, -10],
      [190, -10],
      [190, -30],
      [10, -30],
    ].map(([x, z]) => ({ x, z })),
  }
  const grid = { cols: 4, rows: 4, bounds: [0, 0, 200, 200] }
  assert.deepEqual(corridorTiles(db, geo, grid, 5), [12, 13, 14, 15])
})

test('a buffer touching a tile boundary selects both tiles even with unequal pixel pitches', async (t) => {
  const db = await open()
  t.after(() => db.close())
  const grid = { cols: 10, rows: 1, tile: 256, bounds: [0, 24.4, 640, 50] }
  const road = (x) => ({ lon: 0, lat: 0, sx: 1, sz: 1, points: [{ x, z: -33 }, { x, z: -37 }] })
  // The 2 m buffer reaches the west edge of column 3 at exactly 192 m.
  assert.deepEqual(corridorTiles(db, road(194), grid, 2), [2, 3])
  assert.deepEqual(corridorTiles(db, road(194 + 1e-9), grid, 2), [3])
})

test('budget rejection and cancellation stop further requests, retry reuses only completed ranges', async (t) => {
  const ids = [0, 1, 6, 10]
  const cache = rangeStore()
  const plan = planAerial(ids, cache)
  const abort = new AbortController()
  let calls = 0
  const request = async (_, { headers }) => {
    calls++
    return reply(headers)
  }
  await assert.rejects(readTiles(plan, { ...options(request), limit: plan.transfer - 1 }), /exceeds/)
  assert.equal(calls, 0)
  let start
  await assert.rejects(
    readTiles(plan, {
      ...options(request),
      signal: abort.signal,
      progress() {
        start = performance.now()
        abort.abort()
      },
    }),
    { name: 'AbortError' },
  )
  t.diagnostic('Abort to rejection ' + (performance.now() - start).toFixed(2) + ' ms')
  assert.equal(calls, 1)
  const retry = planAerial(ids, cache)
  assert.equal(retry.hits, 2)
  assert.equal((await readTiles(retry, options(request))).size, 4)
  assert.equal(calls, 3)
  assert.equal(planAerial(ids, cache, { ...index, sha256: 'other-release' }).hits, 0)
  assert.equal(
    planAerial(ids, cache, { ...index, tiles: index.tiles.map((tile) => ({ ...tile, digest: 'different' })) })
      .hits,
    0,
  )
})

test('rejected or uncacheable responses cannot poison another draft', async () => {
  const cache = rangeStore()
  const plan = planAerial([0], cache)
  for (const response of [
    new Response(data),
    new Response('unavailable', { status: 403 }),
    new Response('bad', { status: 206 }),
    reply(planHeader(), { 'Content-Range': 'bytes 0-12/14' }),
    reply(planHeader(), {}, data.subarray(0, 1)),
    reply(planHeader(), {}, new Uint8Array(data.length)),
  ]) {
    await assert.rejects(
      readTiles(
        plan,
        options(async () => response),
      ),
    )
    assert.equal(cache.size, 0)
  }
  function planHeader() {
    return { Range: 'bytes=0-' + (index.tiles[0].size - 1) }
  }
  for (const policy of ['private', 'no-store', 'no-cache']) {
    await readTiles(
      plan,
      options(async () => reply(planHeader(), { 'Cache-Control': policy })),
    )
    assert.equal(cache.size, 0)
  }
  const small = rangeStore(Math.max(index.tiles[0].size, index.tiles[1].size))
  await readTiles(
    planAerial([0, 1], small),
    options(async (_, { headers }) => reply(headers)),
  )
  assert.equal(planAerial([0, 1], small).hits, 1)
  assert.equal(small.size, index.tiles[1].size)
})
