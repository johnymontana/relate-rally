import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveProviders, services, mapzen, sentinel, receipt, download, report } from './providers.js'
import { liveTerrain } from './build.js'
import { terrariumHeight } from './sources.js'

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

test('Terrarium heights preserve negative and fractional samples and reject alpha gaps', () => {
  assert.equal(terrariumHeight([127, 250, 128, 255], 0), -5.5)
  assert.equal(terrariumHeight([128, 0, 0, 255], 0), 0)
  assert.equal(terrariumHeight([128, 1, 1, 255], 0), 1 + 1 / 256)
  assert.throws(() => terrariumHeight([128, 0, 0, 0], 0))
  assert.throws(() => terrariumHeight([0, 0, 0, 255], 0))
})
