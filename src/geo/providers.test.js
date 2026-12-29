import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveProviders,
  services,
  mapzen,
  sentinel,
  receipt,
  download,
  report,
  overpass,
  overpassEndpoints,
} from './providers.js'
import { liveTerrain } from './build.js'
import { terrarium } from './sources.js'

const town = [7.442, 43.873, 7.455, 43.882]
const forest = [-121.791, 45.289, -121.743, 45.31]
const ids = (array) => array.map((p) => p.id)

test('coverage is provisional and selection gates each product by rights, extent, expiry and vertical reference', () => {
  assert.deepEqual(ids(resolveProviders(town).terrain), ['IGN LiDAR HD', mapzen])
  assert.deepEqual(ids(resolveProviders(forest).terrain), ['USGS 3DEP', mapzen])
  assert.deepEqual(ids(resolveProviders(forest).imagery), [sentinel])
  assert.deepEqual(ids(resolveProviders([9.69, 42, 9.71, 42.1]).terrain), [mapzen])
  const off = resolveProviders(town, { disabled: ['imagery', 'IGN LiDAR HD', 'landscape'] })
  assert.deepEqual(ids(off.terrain), [mapzen])
  assert.deepEqual(ids(off.roads), ['overpass'])
  assert.equal(off.landscape.length + off.imagery.length, 0)
  const us = services.find((p) => p.id === 'USGS 3DEP')
  for (const bad of [
    { disabled: true, enabled: false },
    { expires: '2024-01-01' },
    { expires: 'invalid' },
    { datum: 'unsupported' },
    { unit: 'ft' },
    { id: 'streets' },
  ])
    assert.equal(
      resolveProviders(forest, { now: Date.UTC(2026, 0, 1) }, [{ ...us, ...bad }]).terrain.length,
      0,
    )
  for (const p of Object.values(resolveProviders(town)).flat()) {
    assert.ok(p.notice && p.limit && p.fallback)
    assert.equal(p.coverage, 'unknown')
  }
})

test('whole product requests reject partial and rate limited bodies, enforce shared caps and keep no request details', async (t) => {
  const plan = resolveProviders(forest)
  const p = plan.terrain.at(-1)
  let status = 429
  t.mock.method(globalThis, 'fetch', async () => new Response('abcd', { status }))
  const read = () => download('https://example.invalid/private?token=123', undefined, p)
  await assert.rejects(read(), /rate limited/)
  status = 206
  await assert.rejects(read(), /incomplete response/)
  status = 200
  p.limit = 6
  assert.equal((await read()).size, 4)
  await assert.rejects(read(), /over budget/)
  const log = receipt(plan)
  assert.equal(log[0].bytes, 8)
  assert.equal(log[0].requests, 4)
  assert.doesNotMatch(JSON.stringify(log), /private|token|https/)
  assert.equal(resolveProviders(forest).terrain.at(-1).bytes, 0)
})

test('missing elevations reject the entire product without stitching or counting synthetic coverage', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!url.includes('geopf')) throw Error('offline')
    const args = new URL(url).searchParams
    const data = new Float32Array(Number(args.get('WIDTH')) * Number(args.get('HEIGHT'))).fill(45)
    data[0] = -9999
    return new Response(data)
  })
  const plan = resolveProviders(town)
  const terrain = await liveTerrain(town, undefined, plan)
  assert.ok(terrain.fictional)
  assert.deepEqual(
    receipt(plan).map((p) => p.failure),
    ['incomplete grid', 'unavailable'],
  )
  await assert.rejects(liveTerrain(town, AbortSignal.abort()), /abort/i)
  const row = { start: 0, end: 1, width: 6, evidence: 'mapped' }
  const facts = {
    fictional: true,
    length: 1000,
    linear: {},
    sections: [row],
    surfaces: [row],
    observations: [{ id: 'mapped', confidence: 'mapped' }],
    buildings: [],
  }
  const result = report({ facts, terrain })
  assert.equal(result.grid + result.mapped + result.width + result.surface, 0)
  assert.equal(result.roads, 'Practice road')
})

test('Terrarium joins four tiles and rejects a single masked or implausible height', async (t) => {
  const area = [-0.01, -0.01, 0.01, 0.01]
  const product = resolveProviders(area).terrain.at(-1)
  const tiles = [
    [127, 250, 128, 255],
    [128, 0, 0, 255],
    [128, 1, 1, 255],
    [128, 5, 0, 255],
  ].map((pixel) => {
    const bytes = new Uint8ClampedArray(256 * 256 * 4)
    for (let i = 0; i < bytes.length; i += 4) bytes.set(pixel, i)
    return bytes
  })
  t.mock.method(globalThis, 'fetch', async (url) => {
    const [, x, y] = url.match(/\/12\/(\d+)\/(\d+)\.png$/)
    return new Response(String((y - 2047) * 2 + (x - 2047)))
  })
  const load = (signal) => terrarium(area, signal, product, async (blob) => tiles[await blob.text()])
  const { width, height, data } = await load()
  assert.equal(product.requests, 4)
  assert.equal(width, 512)
  assert.equal(height, 512)
  assert.equal(data[255], -5.5)
  assert.equal(data[256], 0)
  assert.equal(data.at(-257), 1 + 1 / 256)
  assert.equal(data.at(-256), 5)
  tiles[3][3] = 0
  await assert.rejects(load(), /Incomplete terrain tile/)
  tiles[3].set([0, 0, 0, 255])
  await assert.rejects(load(), /Incomplete terrain tile/)
  await assert.rejects(load(AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(product.requests, 12)
})

test('road lookups hedge across Overpass instances, skip partial answers and stop on cancellation', async (t) => {
  const host = (url) => overpassEndpoints.findIndex((e) => url.startsWith(e + '?data='))
  const complete = { osm3s: { timestamp_osm_base: '2026-12-29T00:00:00Z' }, elements: [] }
  const answers = [
    () => new Response('busy', { status: 429 }),
    () => Response.json({ elements: [], remark: 'runtime error: Query timed out' }),
    () => Response.json(complete),
  ]
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    seen.push(host(url))
    return answers[host(url)](signal)
  })
  let product = resolveProviders(forest).roads[0]
  assert.deepEqual(await overpass('way(1);out;', undefined, product), complete)
  assert.deepEqual(seen, [0, 1, 2])
  assert.deepEqual(receipt({ roads: [product] }), [
    { id: 'overpass', layer: 'roads', release: null, bytes: product.bytes, requests: 3 },
  ])
  assert.doesNotMatch(JSON.stringify(receipt({ roads: [product] })), /https|coffee|openstreetmap\.fr/)

  // A silent first instance must not consume the whole road timeout.
  const hung = []
  answers[0] = (signal) =>
    new Promise((_, reject) => {
      hung.push(signal)
      signal.addEventListener('abort', () => reject(signal.reason))
    })
  answers[1] = () => Response.json(complete)
  seen.length = 0
  product = resolveProviders(forest).roads[0]
  assert.deepEqual(await overpass('way(1);out;', undefined, product, { hedge: 5 }), complete)
  assert.deepEqual(seen, [0, 1])
  assert.equal(hung[0].aborted, true)
  assert.equal(product.failure, undefined)

  answers[0] = answers[1] = answers[2] = () => new Response('', { status: 504 })
  product = resolveProviders(forest).roads[0]
  await assert.rejects(overpass('way(1);out;', undefined, product))
  assert.equal(product.requests, 3)
  assert.equal(product.failure, 'incomplete response')

  seen.length = 0
  const controller = new AbortController()
  answers[0] = (signal) => {
    controller.abort()
    throw signal.reason
  }
  product = resolveProviders(forest).roads[0]
  await assert.rejects(overpass('way(1);out;', controller.signal, product, { hedge: 5 }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(seen, [0])
})
