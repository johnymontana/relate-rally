import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { readTrack, trimTrack, trackArea, matchRecording, TRACK_BYTES } from './track.js'
import { prepareNetwork } from './network.js'
import { applyRecipe, reverseRecipe } from './pins.js'
import { planCourse } from '../graph/planner.js'

const bytes = (id) => readFile(new URL(import.meta.resolve(id)))
const wasm = {
  relateWasm: await bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: await bytes('@johnymontana/spatially-relate/spatial.wasm'),
}
const file = (content) =>
  new File([typeof content === 'string' ? content : JSON.stringify(content)], 'sensitive-name.gpx')
const line = [
  [7, 44],
  [7.005, 44],
  [7.01, 44],
]
const other = line.map(([lon, lat]) => [lon, lat + 0.003])
const roads = [line, other].map((line, i) => ({ wayId: i + 1, line }))
const polygon = [
  [6.9, 43.9],
  [6.9, 44.1],
  [7.1, 44.1],
  [7.1, 43.9],
]
const terrain = { bounds: [6.9, 43.9, 7.1, 44.1], width: 2, height: 2, data: new Float32Array(4) }

test('private reader keeps GPX segments and GeoJSON parts separate, retaining no elevation or attributes', async () => {
  const gpx =
    '<gpx version="1.1" creator="synthetic" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>secret</name>' +
    [line, other]
      .map(
        (points) =>
          '<trkseg>' +
          points
            .map(([lon, lat]) => '<trkpt lon="' + lon + '" lat="' + lat + '"><ele>1254</ele></trkpt>')
            .join('') +
          '</trkseg>',
      )
      .join('') +
    '</trk></gpx>'
  const geo = {
    type: 'Feature',
    properties: { name: 'secret' },
    geometry: { type: 'MultiLineString', coordinates: [line, other] },
  }
  for (const input of [gpx, geo]) {
    // No Relate database module is needed until the player requests a match.
    const parts = await readTrack(file(input), { spatialWasm: wasm.spatialWasm })
    assert.deepEqual(
      parts.map((p) => p.points),
      [line, other],
    )
    assert.doesNotMatch(JSON.stringify(parts), /secret|sensitive-name/)
  }
})

test('GPX routes and repeated GeoJSON parts retain only horizontal coordinates', async () => {
  const gpx =
    '<gpx version="1.1" creator="synthetic" xmlns="http://www.topografix.com/GPX/1/1"><rte>' +
    line.map(([lon, lat]) => `<rtept lon="${lon}" lat="${lat}"/>`).join('') +
    '</rte></gpx>'
  const feature = {
    type: 'Feature',
    properties: { name: 'private' },
    geometry: { type: 'LineString', coordinates: line.map((p) => [...p, 999]) },
  }
  const [route] = await readTrack(file(gpx), wasm)
  assert.deepEqual(route.points, line)
  const parts = await readTrack(file({ type: 'FeatureCollection', features: [feature, feature] }), wasm)
  assert.deepEqual(parts, [route, route])
  await assert.rejects(readTrack(file(gpx + 'trailing garbage'), wasm))
})

test('an explicit local frame or CRS override cannot be silently interpreted as degrees', async () => {
  const geometry = { type: 'LineString', coordinates: line }
  const crs = { type: 'name', properties: { name: 'urn:ogc:def:crs:EPSG::3857' } }
  for (const input of [
    { ...geometry, crs },
    { type: 'Feature', geometry: { ...geometry, frame: 'local' } },
    { type: 'FeatureCollection', features: [{ type: 'Feature', geometry, crs }] },
  ])
    await assert.rejects(readTrack(file(input), wasm), /WGS84/)
})

test('a long drive can be cut at exact interior endpoints before computing provider bounds', async () => {
  const [part] = await readTrack(
    file({
      type: 'LineString',
      coordinates: [
        [0, 0],
        [1, 0],
      ],
    }),
    wasm,
  )
  const trimmed = trimTrack(part, 50000, 58000)
  assert.ok(Math.abs(trimmed[0][0] * 111320 - 50000) < 0.001)
  assert.ok(Math.abs(trimmed.at(-1)[0] * 111320 - 58000) < 0.001)
  assert.ok(trackArea(trimmed).polygon.every(([x]) => x > 0.4 && x < 0.6))
  assert.throws(() => trimTrack(part, 0, 8001))
  assert.throws(() => trimTrack(part, 20, 10))
  assert.equal(
    trackArea([
      [7.37, 43.98],
      [7.39, 43.98],
    ]).local,
    true,
  )
})

test('oversize, corrupt, out of range and excessive parts fail before route planning', async () => {
  for (const input of [
    '{',
    '<gpx>',
    '<gpx><!DOCTYPE abc>',
    '',
    { type: 'Point', coordinates: [7, 44] },
    { type: 'LineString', coordinates: [[7, 86], [8, 86]] },
    { type: 'LineString', coordinates: [[179.99, 0], [-179.99, 0]] },
    { type: 'LineString', coordinates: Array.from({ length: 50001 }, (_, i) => line[i % 3]) },
    {
      type: 'LineString',
      coordinates: [
        [7, 44],
        [7, 91],
      ],
    },
    { type: 'MultiLineString', coordinates: Array.from({ length: 65 }, () => line) },
  ])
    await assert.rejects(readTrack(file(input), wasm))
  await assert.rejects(readTrack({ size: TRACK_BYTES + 1 }, wasm), /4 MiB/)
})

test('directed match preserves reverse geometry, local pin repair and constrained driving distance', async () => {
  const sample = [
    [7.009, 44],
    [7.004, 44],
    [7.0001, 44],
  ]
  const { recipe, metres } = await matchRecording(sample, roads, polygon, wasm)
  assert.ok(recipe.stops.some((s) => s.direction === -1))
  const base = prepareNetwork(roads, polygon, terrain)
  const build = async (r) => planCourse(await applyRecipe(base, terrain, r, wasm), terrain, { distance: 500 })
  const route = await build(recipe)
  assert.ok(Math.abs(route.length - metres) < 0.05)
  assert.ok(route.visits.every((v) => v.from > v.to))
  const back = await build(reverseRecipe(recipe))
  assert.deepEqual(route.route[0], back.route.at(-1))
  assert.ok(back.visits.every((v) => v.from < v.to))
  assert.deepEqual(Object.keys(recipe.recording).sort(), ['review', 'samples', 'uncertain'])
})

test('parallel roads need review, disconnected parts and far outliers cannot produce a drive', async () => {
  const adjacent = line.map(([x, y]) => [x, y + 0.0002])
  const track = [
    [7.0001, 44],
    [7.004, 44],
    [7.009, 44.0002],
  ]
  const { recipe } = await matchRecording(track, [roads[0], { wayId: 3, line: adjacent }], polygon, wasm)
  assert.equal(recipe.recording.review, true)
  await assert.rejects(
    matchRecording([line[0], line[1], other[1], other[2]], roads, polygon, wasm),
    /disconnected|Gap/,
  )
  await assert.rejects(
    matchRecording(
      [
        [7.05, 44],
        [7.08, 44],
      ],
      roads,
      polygon,
      wasm,
    ),
  )
})

test('noisy switchback retains both legs and uses only connected mapped edges at a nearby bridge', async () => {
  const bend = [
    [7, 44],
    [7.004, 44],
    [7.0042, 44.00008],
    [7.004, 44.00016],
    [7, 44.00016],
  ]
  const network = [
    { wayId: 30, line: bend, nodeIds: [1, 2, 3, 4, 5] },
    {
      wayId: 40,
      level: 1,
      line: [
        [7.002, 43.998],
        [7.002, 44.002],
      ],
      nodeIds: [6, 7],
    },
  ]
  const trace = [
    [7.0001, 44.00001],
    [7.002, 44.00002],
    [7.0038, 44.00001],
    [7.0042, 44.00008],
    [7.0038, 44.00014],
    [7.002, 44.00015],
    [7.0001, 44.00016],
  ]
  const result = await matchRecording(trace, network, polygon, wasm)
  assert.ok(result.metres > 600)
  assert.ok(result.recipe.stops.every((s) => s.ref.startsWith('30/0/')))
  const base = prepareNetwork(network, polygon, terrain)
  const route = planCourse(await applyRecipe(base, terrain, result.recipe, wasm), terrain)
  assert.ok(Math.abs(route.length - result.metres) < 0.5)
  assert.ok(route.route.some((p) => p[0] > 7.0041))
})
