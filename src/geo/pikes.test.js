import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { Road, courseGeo } from '../drive.js'
import { measure } from '../graph/course.js'
import { defaultStage, sampleHeight } from './index.js'
import { trackRows } from './occupancy.js'
import { distance } from './presets.js'

const stage = await defaultStage('pikes')
const geo = courseGeo(stage)

test('Pikes Peak follows the highway through the uphill branch at Glen Cove to the summit', async () => {
  const bytes = await readFile(new URL('../../public/pikes/road.json.gz', import.meta.url))
  const { nodes, ways } = JSON.parse(gunzipSync(bytes))
  assert.equal(nodes.length, 791)
  assert.equal(ways.length, 12)
  assert.equal(ways[8].id, 243875440)
  assert.deepEqual(nodes[0], [452805626, -105.0374499, 38.9213655])
  assert.deepEqual(nodes.at(-1), [452805018, -105.0439343, 38.8399513])
  assert.deepEqual(stage.route[0].slice(0, 2), nodes[0].slice(1))
  assert.deepEqual(stage.route.at(-1).slice(0, 2), nodes.at(-1).slice(1))

  // Visit every mapped node in order. The largest gap in the survey is 150 m.
  const points = measure(geo.points)
  let i = 0
  for (const [id, lon, lat] of nodes) {
    const x = (lon - geo.lon) * geo.sx,
      z = (geo.lat - lat) * geo.sz
    let nearest = i,
      error = Infinity
    for (let j = i; j < points.length && points[j].meters - points[i].meters < 200; j++) {
      const d = Math.hypot(x - points[j].x, z - points[j].z)
      if (d < error) {
        nearest = j
        error = d
      }
    }
    assert.ok(error < 7.5, 'off the highway at OSM node ' + id)
    i = nearest
  }
  assert.equal(stage.length, 19746.33)
  assert.ok(Math.abs(points.at(-1).meters - stage.length) < 0.01)
})

test('the Pikes Peak DEM retains the road grade, the exposed ridge and the Bottomless Pit', () => {
  const { terrain, route } = stage
  assert.equal(terrain.source, 'USGS 3DEP')
  assert.equal(terrain.resolution, 1)
  assert.equal(terrain.backgroundResolution, 10)
  assert.ok(Math.abs(sampleHeight(terrain, -105.0708449, 38.8642018) - 3975.83) < 0.1)
  assert.ok(Math.abs(sampleHeight(terrain, -105.0466447, 38.8539111) - 3539.12) < 0.1)
  assert.ok(Math.abs(route[0][2] - 2862.76) < 0.1)
  assert.ok(Math.abs(route.at(-1)[2] - 4298.78) < 0.1)
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1],
      b = route[i],
      step = distance(a, b)
    assert.ok(step > 0 && step < 4.9)
    assert.ok(Math.abs(b[2] - a[2]) / step < 0.14)
  }
  for (const { x, y, z } of geo.points) {
    const ground = sampleHeight(terrain, geo.lon + x / geo.sx, geo.lat - z / geo.sz)
    assert.ok(Math.abs(ground - (geo.alt + y)) < 0.2)
  }
})

test('the snow and ice mesh changes at all 34 grip boundaries on the hill climb', () => {
  const { surfaceSpans, surface } = stage
  const length = measure(geo.points).at(-1).meters
  const road = new Road({ points: geo.points, surfaceSpans, length }, surface)
  assert.equal(surface, 'snow')
  assert.equal(surfaceSpans.length, 35)
  assert.equal(surfaceSpans.at(-1).end, 1)
  const rows = new Map(trackRows(road).map((p) => [p.m, p]))
  for (const [i, span] of surfaceSpans.entries()) {
    assert.equal(span.surface, i % 2 ? 'ice' : 'snow')
    const boundary = span.end * length
    const before = road.at(boundary - 0.01)
    assert.equal(before.surface, span.surface)
    if (i + 1 < surfaceSpans.length) {
      const after = rows.get(boundary)
      assert.equal(after.surface, surfaceSpans[i + 1].surface)
      assert.equal(after.width, before.width)
    }
  }
})
