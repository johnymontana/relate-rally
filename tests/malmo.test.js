import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { Line3, Vector3 } from 'three'
import { courseGeo } from '../src/drive.js'
import { measure } from '../src/graph/course.js'
import { defaultStage, presets } from '../src/geo/index.js'
import { inside } from '../src/geo/roads.js'
import { joinFootprints, sectionLines } from '../src/geo/footprints.js'
import source from '../src/geo/malmo.json' with { type: 'json' }

const bytes = (path) => readFile(new URL(path, import.meta.url))
const city = JSON.parse(gunzipSync(await bytes('../public/malmo/city.json.gz')))
const stage = await defaultStage()
const geo = courseGeo(stage)

test('Malmö is the offline default from Skeppsbron to Lilla Varvsgatan', () => {
  assert.equal(stage.id, 'malmo')
  assert.deepEqual(
    presets.map((p) => p.id),
    ['malmo', 'pikes', 'turini', 'argent', 'mairis', 'moulinet'],
  )
  assert.deepEqual(stage.route[0], [12.9995049, 55.6077819, 0])
  assert.deepEqual(stage.route.at(-1), [12.9770628, 55.6130858, 0])
  assert.deepEqual(city.stage.route, source.route)
  assert.deepEqual(city.stage.ways, source.ways)
  assert.deepEqual(city.origin, source.route[0])
  assert.equal(geo.sx, city.stage.sx)
  assert.equal(geo.sz, city.stage.sz)
  assert.deepEqual(
    city.streets.map(([, name]) => name),
    [
      'Skeppsbron',
      'Neptunigatan',
      'Nordenskiöldsgatan',
      'Tyfongatan',
      'Klaffbron',
      'Stora Varvsgatan',
      'Einar Hansens esplanad',
      'Lilla Varvsgatan',
    ],
  )
  assert.deepEqual(
    city.streets.map(([m]) => Math.round(m)),
    [0, 195, 425, 848, 890, 925, 1638, 1995],
  )
  assert.ok(Math.abs(measure(geo.points).at(-1).meters - 2279.46) < 0.01)
})

test('the 850 race samples stay within a metre of the OSM centreline after smoothing', () => {
  const vertices = source.route.map(
    ([lon, lat]) => new Vector3((lon - geo.lon) * geo.sx, 0, (geo.lat - lat) * geo.sz),
  )
  const segments = vertices.slice(1).map((p, i) => new Line3(vertices[i], p))
  const nearest = new Vector3()
  const errors = geo.points
    .map(({ x, z }) => {
      const p = new Vector3(x, 0, z)
      return Math.min(...segments.map((line) => line.closestPointToPoint(p, true, nearest).distanceTo(p)))
    })
    .sort((a, b) => a - b)
  assert.equal(errors.length, 850)
  assert.ok(errors[Math.floor(0.95 * errors.length)] < 0.19)
  assert.ok(errors.at(-1) < 1)
})

test('the entire smoothed driving line stays on paved ground across the basins', () => {
  const contains = (p, polygons) =>
    polygons.some(([outer, ...holes]) => inside(p, outer) && !holes.some((h) => inside(p, h)))
  for (const { x, z } of geo.points) {
    assert.ok(contains([x, z], city.ground), 'missing deck at ' + [x, z])
    assert.ok(!contains([x, z], city.walks), 'curb at ' + [x, z])
  }
})

test('spatially-relate reproduces landmark distances from the final line', async () => {
  const buildings = city.buildings.filter((b) => b.model)
  const gps = (r) => r.map(([x, z]) => [geo.lon + x / geo.sx, geo.lat - z / geo.sz])
  const rows = await joinFootprints(
    sectionLines(geo, [{ end: 1 }]),
    buildings.map((b) => ({
      id: b.id,
      ring: gps(b.ring),
      holes: b.holes.map(gps),
    })),
    {
      relateWasm: await bytes(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm')),
      spatialWasm: await bytes(import.meta.resolve('@johnymontana/spatially-relate/spatial.wasm')),
    },
  )
  assert.equal(buildings.length, 7)
  for (const b of buildings) {
    const match = rows.find((r) => r.building === b.id)
    if (b.model === 'live') assert.equal(match, undefined)
    else assert.ok(Math.abs(match.distanceM - b.near) < 0.051, b.model)
  }
  assert.equal(buildings.find((b) => b.model === 'story').near, 11.2)
  for (const name of [...buildings.map((b) => b.model), 'lighthouse', 'bridge']) {
    const glb = await bytes('../public/malmo/' + name + '.glb')
    assert.equal(glb.toString('ascii', 0, 4), 'glTF')
    const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)))
    assert.ok(json.meshes.length)
    assert.ok(!json.images?.some((image) => image.uri), name + ' should embed its textures')
  }
})
