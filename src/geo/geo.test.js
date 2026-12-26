import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { buildStage, drape, sampleHeight } from './index.js'
import { distance, turiniPresets as presets } from './presets.js'
import { asWays, clip, inside } from './roads.js'
import { decodeNetwork, prepareNetwork } from './network.js'
import { decodeTurini } from './terrain.js'
import init from '@relate/relate-wasm'

const wasm = new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))
await init({ module_or_path: await readFile(wasm) })

const box = [
  [7.38, 43.97],
  [7.406, 43.97],
  [7.406, 43.988],
  [7.38, 43.988],
]
const foreign = [
  [23.7, 61.46],
  [23.74, 61.46],
  [23.74, 61.48],
  [23.7, 61.48],
]

test('the bundled DEM represents the pass and all four preset roads', async () => {
  const bytes = await readFile(new URL('../../public/geo/turini.dem', import.meta.url))
  const t = await decodeTurini(new Blob([bytes]))
  assert.equal(t.tiles.width, 7200)
  assert.equal(t.tiles.height, 7800)
  assert.ok(Math.abs(sampleHeight(t, 7.3916029, 43.9775666) - 1606.35) < 0.1)
  assert.ok(Math.abs(sampleHeight(t, 7.3688292, 43.9770033) - 1333.69) < 0.1)
  assert.equal(presets.length, 4)
  for (const preset of presets) {
    const line = drape(preset.route, t)
    assert.deepEqual(line[0].slice(0, 2), preset.route[0])
    let length = 0
    for (let i = 1; i < line.length; i++) {
      const step = distance(line[i - 1], line[i])
      assert.ok(step > 0 && step < 5)
      assert.ok(Math.abs(line[i][2] - line[i - 1][2]) <= step * 0.22001)
      length += step
    }
    assert.ok(Math.abs(length - preset.length) < 0.1)
  }
})

test('the Turini road pack contains all three surfaces and preserves every clipped metre', async () => {
  const packed = new Blob([await readFile(new URL('../../public/geo/roads.json.gz', import.meta.url))])
  const terrain = await decodeTurini(
    new Blob([await readFile(new URL('../../public/geo/turini.dem', import.meta.url))]),
  )
  const ways = await decodeNetwork(packed)
  const plain = await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).blob()
  assert.deepEqual(await decodeNetwork(plain), ways)
  assert.ok(ways.length > 100)
  const { nodes, edges } = prepareNetwork(ways, box, terrain)
  assert.ok(edges.length > 100)
  assert.deepEqual(new Set(edges.map((e) => e.surface)), new Set(['asphalt', 'gravel', 'dirt']))
  let expected = 0,
    observed = 0
  for (const { line } of ways)
    for (let i = 1; i < line.length; i++) {
      for (const [a, b] of clip(line[i - 1], line[i], box)) expected += distance(a, b)
    }
  for (const [i, edge] of edges.entries()) {
    assert.equal(edge.id, i)
    assert.notEqual(edge.a, edge.b)
    assert.ok(edge.meters > 0 && edge.meters < 211)
    assert.ok(edge.line.every((p) => inside(p, box)))
    const a = nodes[edge.a],
      b = nodes[edge.b]
    assert.deepEqual(edge.line[0], [a.lon, a.lat])
    assert.deepEqual(edge.line.at(-1), [b.lon, b.lat])
    observed += edge.meters
  }
  assert.ok(Math.abs(observed - expected) < 0.1)
  assert.deepEqual(prepareNetwork(ways, foreign, terrain), { nodes: [], edges: [] })
})

const square = [
  [0, 0],
  [0.01, 0],
  [0.01, 0.01],
  [0, 0.01],
]
const flat = { bounds: [0, 0, 0.01, 0.01], width: 2, height: 2, data: new Float32Array(4) }

test('OSM node IDs connect branches, keep coincident overpasses separate and deduplicate reversed segments', () => {
  const crossing = [0.005, 0.005]
  const way = (id, nodes, points, tags) => ({
    type: 'way',
    id,
    nodes,
    geometry: points.map(([lon, lat]) => ({ lon, lat })),
    tags,
  })
  const left = [0.0045, 0.005],
    right = [0.0055, 0.005],
    north = [0.005, 0.0055]
  const ways = asWays({
    elements: [
      way(10, [1, 2, 3], [left, crossing, right], { name: 'Road', highway: 'residential' }),
      way(11, [2, 4], [crossing, north], { highway: 'track', tracktype: 'grade4' }),
      way(12, [5, 6], [crossing, [0.005, 0.0045]], { highway: 'service', surface: 'compacted' }),
      way(13, [3, 2], [right, crossing], { name: 'Duplicate', highway: 'residential' }),
    ],
  })
  const { nodes, edges } = prepareNetwork(ways, square, flat)
  assert.equal(nodes.length, 6)
  assert.equal(edges.length, 4)
  const [west, east, branch, bridge] = edges
  assert.equal(west.b, east.a)
  assert.equal(west.b, branch.a)
  assert.notEqual(west.b, bridge.a)
  assert.equal(branch.surface, 'dirt')
  assert.equal(branch.inferredSurface, true)
  assert.equal(bridge.surface, 'gravel')
  assert.equal(bridge.inferredSurface, false)
})

test('a polygon clips disconnected islands, protects boundary roads, and splits roundabouts', () => {
  const ring = [
    [0, 0],
    [0.003, 0],
    [0.003, 0.003],
    [0.002, 0.003],
    [0.002, 0.001],
    [0.001, 0.001],
    [0.001, 0.003],
    [0, 0.003],
  ]
  const { nodes, edges } = prepareNetwork(
    [
      {
        line: [
          [-0.001, 0.002],
          [0.004, 0.002],
        ],
      },
      {
        line: [
          [0, 0],
          [0.001, 0],
        ],
      },
      {
        line: [
          [0.0004, 0.0004],
          [0.0006, 0.0004],
          [0.0006, 0.0006],
          [0.0004, 0.0004],
        ],
      },
    ],
    ring,
    flat,
  )
  assert.equal(edges.length, 6)
  assert.equal(nodes.length, 9)
  assert.notEqual(edges[0].b, edges[1].a)
  assert.equal(edges.at(-1).b, edges[3].a)
  assert.ok(edges.every((e) => e.a !== e.b))
})

test('two equal-height endpoints retain their intervening ridge and hairpin vertices', () => {
  const terrain = {
    bounds: [0, 0, 0.0015, 0.01],
    width: 3,
    height: 2,
    data: Float32Array.of(0, 8, 0, 0, 8, 0),
  }
  const line = [
    [0, 0.002],
    [0.0005, 0.002],
    [0.00075, 0.0021],
    [0.001, 0.002],
    [0.0015, 0.002],
  ]
  const {
    edges: [ridge],
  } = prepareNetwork([{ line }], square, terrain)
  assert.deepEqual(ridge.line, line)
  assert.ok(ridge.climb > 5 && ridge.descent > 5)
  assert.ok(Math.abs(ridge.climb - ridge.descent) < 1e-6)
})

test('a concave boundary splits a line that exits then re-enters the area', () => {
  const ring = [
    [0, 0],
    [3, 0],
    [3, 3],
    [2, 3],
    [2, 1],
    [1, 1],
    [1, 3],
    [0, 3],
  ]
  assert.deepEqual(clip([-1, 2], [4, 2], ring), [
    [
      [0, 2],
      [1, 2],
    ],
    [
      [2, 2],
      [3, 2],
    ],
  ])
})

test('a failed request gives explicit simulated provenance and stays inside the area', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Offline')
  })
  const stage = await buildStage(foreign)
  assert.equal(stage.fictional, true)
  assert.equal(stage.terrain.fictional, true)
  assert.equal(stage.imagery, null)
  assert.ok(stage.route.every((p) => inside(p, foreign) && Number.isFinite(p[2])))
})

test('no mapped roads, invalid selection and cancellation are distinct from offline mode', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ elements: [] }))
  await assert.rejects(buildStage(box.slice(0, 2)), /map points/)
  await assert.rejects(
    buildStage([
      [0, 0],
      [1, 0],
      [1, 1],
    ]),
    /15 km/,
  )
  await assert.rejects(buildStage(foreign, { signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(request.mock.callCount(), 0)
  await assert.rejects(buildStage(foreign), /No connected road/)
  assert.equal(request.mock.callCount(), 1)
})

test('a live-style selection loads disconnected roads before Relate chooses the requested surface', async (t) => {
  const elements = ['asphalt', 'gravel', 'dirt'].map((surface, i) => ({
    type: 'way',
    id: 100 + i,
    nodes: [2 * i + 1, 2 * i + 2],
    tags: { name: surface + ' street', highway: i === 0 ? 'service' : 'track', surface },
    geometry: [23.699, 23.741].map((lon) => ({ lon, lat: 61.465 + i * 0.005 })),
  }))
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.startsWith('https://overpass-api.de/')) return Response.json({ elements })
    throw new TypeError('No DEM or imagery')
  })
  const preferences = { surface: 'gravel', distance: 600 }
  const stage = await buildStage(foreign, { preferences })
  const all = prepareNetwork(asWays({ elements }), foreign, stage.terrain)
  assert.equal(stage.network.nodes, all.nodes.length)
  assert.equal(stage.network.edges, all.edges.length)
  assert.ok(stage.network.candidates > 1)
  assert.equal(stage.length, 600)
  assert.equal(stage.name, 'gravel street')
  assert.equal(stage.match.surfaces.gravel, 1)
  assert.equal(stage.match.inferred, 0)
  assert.equal(stage.fictional, false)
  assert.equal(stage.terrain.fictional, true)
  assert.ok(stage.route.every((p) => inside(p, foreign) && Math.abs(p[1] - 61.47) < 1e-8))
})

test('optional landscape evidence ranks mapped visits without adding roads or requiring the layer', async (t) => {
  let available = true
  let lookups = 0
  const road = {
    type: 'way',
    id: 10,
    nodes: [1, 2],
    tags: { highway: 'tertiary', name: 'Test route' },
    geometry: [23.699, 23.741].map((lon) => ({ lon, lat: 61.47 })),
  }
  const village = {
    type: 'way',
    id: 40,
    tags: { name: 'Test village', place: 'village' },
    geometry: [
      [23.697, 61.46],
      [23.742, 61.46],
      [23.742, 61.48],
      [23.697, 61.48],
      [23.697, 61.46],
    ].map(([lon, lat]) => ({ lon, lat })),
  }
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (!url.startsWith('https://overpass-api.de/')) throw new TypeError('No DEM')
    if (decodeURIComponent(url).includes('["place"')) {
      lookups++
      if (!available) throw new TypeError('No cover')
      return Response.json({ elements: [village] })
    }
    return Response.json({ elements: [road] })
  })
  const preferences = { distance: 600 }
  const control = await buildStage(foreign, { preferences })
  assert.equal(lookups, 0)
  preferences.goals = ['villages', 'climb']
  const mapped = await buildStage(foreign, { preferences })
  assert.deepEqual(mapped.selection.goals.villages.ids, ['osm/way/40'])
  assert.equal(mapped.selection.goals.villages.bonus, 0.8)
  assert.equal(mapped.selection.goals.climb.known, 0)
  assert.equal(mapped.network.edges, control.network.edges)
  available = false
  const fallback = await buildStage(foreign, { preferences })
  assert.equal(lookups, 2)
  assert.equal(fallback.selection.goals.villages.known, 0)
  assert.deepEqual(fallback.route, control.route)
})
