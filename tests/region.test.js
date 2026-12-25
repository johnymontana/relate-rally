import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { compilePack, verifyPack } from '../scripts/region.mjs'
import { checkedBlob, pinned, selectPack } from '../src/geo/region.js'
import {
  registry,
  packLayers,
  permitted,
  affectedAssets,
  removeImagery,
  credits,
} from '../src/geo/releases.js'
import { courseFacts } from '../src/graph/facts.js'
import { approach } from '../src/geo/m70.js'
import { decodeTurini, sampleHeight } from '../src/geo/terrain.js'
import { decodeNetwork, prepareNetwork } from '../src/geo/network.js'

test('pinned rebuild is deterministic, disallowed sources and incompatible optional layers stay isolated', () => {
  verifyPack()
  assert.deepEqual(compilePack(), pinned)
  const broken = structuredClone(pinned)
  broken.layers.find((l) => l.id === 'summit').schema = 9
  assert.equal(selectPack(approach, [broken]).coverage.summit, 'unavailable')
  assert.equal(selectPack(approach).coverage.summit, 'partial')
  broken.layers.find((l) => l.id === 'terrain').decoded = 1e9
  assert.equal(selectPack(approach, [broken]), null)
  assert.equal(selectPack(approach, [broken, pinned]).version, pinned.version)
  assert.equal(selectPack(approach, [{ ...pinned, schema: 9 }]), null)
  const denied = structuredClone(registry)
  denied.ortho.uses = ['lookup']
  const result = packLayers([...pinned.layers, { id: 'unreviewed', sources: ['new'] }], denied)
  assert.deepEqual(result.excluded, ['image', 'unreviewed'])
  assert.ok(
    result.included.some((l) => l.id === 'network') && result.included.some((l) => l.id === 'terrain'),
  )
  assert.ok(result.notices.some((n) => n.includes('ODbL')))
  assert.ok(result.notices.some((n) => n.includes('CDLA')))
  assert.equal(permitted('streets', 'cache'), false)
  assert.equal(permitted('streets', 'lookup'), true)
  assert.equal(permitted('Mapzen Terrain Tiles', 'redistribute'), false)
  assert.equal(permitted('toString', 'lookup'), false)
  assert.doesNotMatch(JSON.stringify(pinned), /https?:|password|token|gpx|coaching/i)
})

test('offline polygon crosses 40-cell terrain boundaries without duplicate links or a height discontinuity', async () => {
  const raw = readFileSync('public/geo/roads.json.gz')
  const ways = await decodeNetwork(await checkedBlob('network', new Blob([gunzipSync(raw)])))
  const terrain = await decodeTurini(
    await checkedBlob('terrain', new Blob([readFileSync('public/geo/turini.dem')])),
  )
  const [w, s, e, n] = approach
  const { nodes, edges } = prepareNetwork(
    ways,
    [
      [w, s],
      [w, n],
      [e, n],
      [e, s],
    ],
    terrain,
  )
  const x = 7.39 // 3200 cells east of the western edge, at the boundary of two tiles.
  const link = edges.find((l) => l.line.some((p) => p[0] < x) && l.line.some((p) => p[0] > x))
  assert.ok(link)
  assert.ok(nodes[link.a] && nodes[link.b])
  assert.equal(new Set(edges.map((l) => l.id)).size, edges.length)
  const lat = link.line.find((p) => p[0] >= x)[1]
  assert.ok(Math.abs(sampleHeight(terrain, x - 1e-10, lat) - sampleHeight(terrain, x + 1e-10, lat)) < 0.001)
  const damaged = readFileSync('public/geo/turini.jpg')
  damaged[42] ^= 1
  await assert.rejects(checkedBlob('image', new Blob([damaged])), /Damaged pack layer image/)
  await assert.rejects(checkedBlob('network', new Blob([raw.slice(5)])), /Unexpected size/)
})

test('offline source references preserve reviewed uses, field evidence and withdrawal without losing the road', () => {
  const course = {
    id: 'mixed',
    pack: { version: pinned.version },
    roadDate: registry.roads.release,
    length: 80,
    surface: 'asphalt',
    terrain: { bounds: pinned.bounds, source: 'IGN LiDAR HD', resolution: 1 },
    imagery: { source: 'IGN BD ORTHO', bounds: pinned.bounds, canvas: { height: 2600 } },
    ways: [
      { id: 1, end: 30, inferred: false },
      { id: 2, end: 80, inferred: true },
    ],
    secret: 'fixture-secret',
  }
  const pilot = {
    sourceDate: '2026-12-24',
    sections: [{ start: 0, end: 1, way: 1, cover: 'unknown', width: 5.5 }],
    buildings: [{ id: 'test-house', height: 10, near: [0], place: { id: 'test-place' } }],
  }
  const geo = {
    alt: 1000,
    points: [
      { x: 0, y: 0, z: 0 },
      { x: 80, y: 0, z: 0 },
    ],
  }
  const facts = courseFacts(course, geo, pilot)
  const ledger = JSON.parse(JSON.stringify(facts.ledger))
  assert.deepEqual(ledger, facts.ledger)
  assert.deepEqual(affectedAssets(ledger, 'topo'), ['sections', 'test-house'])
  assert.deepEqual(affectedAssets(ledger, 'places', '2026-12-16.0'), ['test-place'])
  assert.deepEqual(affectedAssets(ledger, 'places', 'other'), [])
  assert.doesNotMatch(JSON.stringify(ledger), /fixture-secret/)
  assert.equal(ledger.records.find((r) => r.asset === 'test-house').valueM, 10)
  assert.equal(ledger.records.filter((r) => r.field === 'Surface').length, 2)
  assert.match(credits(ledger).join(' '), /Image · BD ORTHO/)
  const withdrawn = removeImagery({ ...course, facts }, 'ortho', null)
  assert.equal(withdrawn.imagery, null)
  assert.equal(withdrawn.facts.surfaces, facts.surfaces)
  assert.deepEqual(affectedAssets(withdrawn.facts.ledger, 'ortho'), [])
  assert.deepEqual(affectedAssets(facts.ledger, 'ortho'), ['imagery'])
})
