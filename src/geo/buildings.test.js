import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Scene, Raycaster, Mesh, MeshBasicMaterial, DoubleSide, Vector3 } from 'three'
import { heightOf, occupied, prepareBuildings, rings } from './buildings.js'
import { openLocal } from '@johnymontana/spatially-relate/local'
import { partitionBuilding } from './volumes.js'
import { joinFootprints, sectionLines } from './footprints.js'
import { refineBuildings } from './proximity.js'
import { shell, summitScene } from '../summit.js'
import { openStage } from '../graph/stage.js'
import { courseFacts, reverseFacts } from '../graph/facts.js'
import init from '@relate/relate-wasm'

const bytes = (id) => readFile(new URL(import.meta.resolve(id)))
const wasm = {
  relateWasm: await bytes('@relate/relate-wasm/relate_bg.wasm'),
  localWasm: await bytes('@johnymontana/spatially-relate/local.wasm'),
  spatialWasm: await bytes('@johnymontana/spatially-relate/spatial.wasm'),
}
await init({ module_or_path: wasm.relateWasm })
const pos = (x, y) => [7 + x / 80000, 44 + y / 111132]
const box = (x, y, w, h) => [pos(x, y), pos(x + w, y), pos(x + w, y + h), pos(x, y + h)]
const cafe = (id, x, y) => ({ id, name: id, category: 'cafe', point: pos(x, y), phone: 'private' })
const wing = (id, x, height) => ({ id, confirmed: true, parent: 'inn', height, ring: box(x, 10, 10, 12) })
const inn = {
  id: 'inn',
  floors: 2,
  ring: box(10, 10, 20, 20),
  holes: [box(18, 18, 4, 4)],
  places: [
    cafe('lodge', 12, 15),
    cafe('restaurant', 14, 16),
    cafe('wall', 10, 17),
    cafe('outside', 9.5, 15),
    cafe('patio', 20, 20),
  ],
  parts: [
    wing('west', 8, 9),
    { ...wing('east', 15, 12), minHeight: 3 },
    { ...wing('wrong', 20, 25), parent: 'elsewhere' },
  ],
}
const points = [0, 20, 40, 60].map((x) => ({ x, y: 0, z: 0 }))
const geo = { points, alt: 900, sx: 80000, sz: 111132, lon: 7, lat: 44 }
const pilot = {
  seed: 12,
  sections: [0, 1, 2].map((i) => ({ start: i / 3, end: (i + 1) / 3, way: 34, width: 5.5, cover: 'unknown' })),
  buildings: prepareBuildings([inn]).map((b) => ({ ...b, near: [0, 1, 2] })),
}
test('neither the fallback nor the full spatial join links an exterior, boundary or courtyard POI', async (t) => {
  const outer = prepareBuildings([inn, { id: 'overlap', ring: box(11, 14, 2, 2) }])[0]
  assert.equal(outer.excluded.find((p) => p.id === 'lodge').reason, 'ambiguous')
  assert.equal(occupied([inn], ...pos(20, 20)), false)
  assert.equal(occupied([inn], ...pos(17, 20)), true)
  t.mock.method(console, 'warn', () => {})
  const run = (fn) => refineBuildings(pilot, geo, [inn], new AbortController().signal, fn)
  const failed = await run(() => Promise.reject(new Error('offline')))
  const full = await run(() => joinFootprints(sectionLines(geo, pilot.sections), [inn], wasm, geo))
  assert.equal(full.proximity, 'footprint')
  for (const p of [failed, full]) {
    const [b] = p.buildings
    assert.deepEqual(
      b.places.map((p) => p.id),
      ['lodge', 'restaurant'],
    )
    assert.deepEqual(
      b.excluded.map((p) => p.reason),
      ['boundary', 'outside', 'outside'],
    )
    assert.equal('phone' in b.places[0], false)
  }
  assert.equal(full.spatial.stations.length, 2)
  assert.equal(full.buildings[0].approaches.length, 1, 'both POIs share one physical approach')
  const course = {
    id: 'lodges',
    name: 'Lodges',
    points,
    length: 60,
    surface: 'asphalt',
    surfaceSpans: [{ surface: 'asphalt', end: 1 }],
  }
  const facts = JSON.parse(JSON.stringify(courseFacts(course, geo, full)))
  assert.equal(facts.ledger.records.find((r) => r.field === 'Building height').confidence, 'estimated')
  assert.equal(facts.ledger.records.filter((r) => r.field === 'Building part').length, 2)
  for (const reverse of [false, true]) {
    const g = openStage({
      ...course,
      pilot: full,
      points: reverse ? points.toReversed() : points,
      facts: reverse ? reverseFacts(facts) : facts,
    })
    t.after(g.close)
    assert.equal(g.geography.seed, 12)
    assert.equal(g.geography.buildings.length, 1)
    assert.equal(g.geography.landmarks.length, 2)
    assert.equal(g.geography.places.length, 6)
    assert.deepEqual(
      g.geography.parts.map((p) => p.part),
      ['east', 'west'],
    )
    assert.equal(g.geography.cues.length, 0)
    assert.deepEqual(g.geography.buildings[0].faces, full.buildings[0].faces)
  }
  facts.buildings[0].approaches[0].closest = 1.2
  assert.throws(() => openStage({ ...course, facts }), /Invalid geographic revision/)
})
test('partitioned wings and parent have one roof per occupied point and no courtyard roof', async () => {
  const local = await openLocal(wasm)
  const faces = partitionBuilding(local, geo, inn)
  assert.deepEqual(faces, partitionBuilding(local, geo, { ...inn, parts: inn.parts.toReversed() }))
  const roofs = []
  let area = 0
  for (const f of faces) {
    const [ring, ...holes] = rings(f).map((r) => r.map(([x, y]) => [(x - 7) * 80000, (y - 44) * 111132]))
    const { walls, roof } = shell(
      ring,
      (x, z) => ({ y: 0.03 * x + z * 0.01 }),
      f.height ?? 6.5,
      holes,
      f.minHeight,
      0,
    )
    walls.computeBoundingBox()
    if (f.part === 'east') assert.equal(walls.boundingBox.min.y, 3)
    const p = roof.getAttribute('position')
    for (let i = 0; i < p.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => new Vector3().fromBufferAttribute(p, i + j))
      const n = b.sub(a).cross(c.sub(a))
      if (n.y > 0) area += n.y / 2
    }
    roofs.push(new Mesh(roof, new MeshBasicMaterial({ side: DoubleSide })))
  }
  assert.ok(Math.abs(area - 384) < 0.001, 'expected 400 minus the 16 square metre courtyard, got ' + area)
  for (const [x, z, count] of [
    [19.5, 20, 0],
    [16.4, 12, 1],
    [11, 16, 1],
    [26, 27, 1],
    [9, 14, 0],
  ]) {
    const ray = new Raycaster(new Vector3(x, 50, z), new Vector3(0, -1, 0))
    assert.equal(roofs.filter((r) => ray.intersectObject(r).length).length, count)
  }
})
test('a transverse wing leaves disconnected parent faces and preserves a hole in one half', async () => {
  const local = await openLocal(wasm)
  const faces = partitionBuilding(local, geo, {
    id: 'inn',
    ring: box(0, 0, 20, 20),
    holes: [box(2, 2, 4, 4)],
    parts: [{ ...wing('strip', 9, 6), ring: box(9, -1, 2, 22) }],
  })
  const parents = faces.filter((f) => !f.part)
  assert.equal(parents.length, 2)
  assert.equal(parents.flatMap((f) => f.holes).length, 1)
  assert.equal(occupied(faces, ...pos(4, 4)), false)
  assert.equal(occupied(parents, ...pos(10, 15)), false)
  assert.equal(occupied(faces, ...pos(10, 15)), true)
})

test('height evidence rejects incompatible grids, voids and vegetation and labels fallbacks', () => {
  const cells = [8, 9, 8, 7, 8, 39, 29].map((h, i) => ({
    roof: true,
    top: 100 + h,
    ground: 100,
    vegetation: i === 5,
    void: i === 6,
  }))
  const roofGrid = { unit: 'm', datum: 'NGF', groundDatum: 'NGF', aligned: true, cells }
  assert.equal(heightOf({ height: 10, roofGrid }).height, 10)
  assert.equal(heightOf({ height: 40, ambiguous: true, roofGrid }).height, 8)
  for (const mismatch of [
    { unit: 'ft' },
    { groundDatum: 'EGM96' },
    { aligned: false },
    { cells: cells.slice(0, 4) },
  ])
    assert.equal(heightOf({ floors: 3, roofGrid: { ...roofGrid, ...mismatch } }).height, 9.75)
  assert.match(heightOf({ height: 300 }).estimate, /Regional/)
  assert.equal(prepareBuildings([{ ...inn, places: [] }])[0].places.length, 0)
})

test('the real hotel keeps one silhouette if Places is missing and only the reviewed place adds a sign', async (t) => {
  const { default: pack } = await import('./m70.json', { with: { type: 'json' } })
  const [hotel] = prepareBuildings(pack.buildings.filter((b) => b.place))
  const local = { ...geo, lon: 7.391, lat: 43.978 }
  const previous = globalThis.document
  globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, fillText() {} }) }) }
  t.after(() => {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  })
  const snapshots = []
  for (const place of [null, 'other', hotel.place.id]) {
    const scene = new Scene()
    const road = {
      geography: {
        buildings: [place ? hotel : { ...hotel, place: undefined }],
        landmarks: place ? [{ id: hotel.id, place }] : [],
      },
    }
    summitScene(scene, road, local, { ground: (x, z) => ({ y: x * 0.1 + z * 0.05 }) }, {})
    assert.equal(scene.children.length, 1)
    const group = scene.children[0]
    assert.equal(group.children.length, place === hotel.place.id ? 3 : 2)
    snapshots.push(group.children.slice(0, 2).map((m) => [...m.geometry.attributes.position.array]))
  }
  assert.deepEqual(snapshots[0], snapshots[1])
  assert.deepEqual(snapshots[0], snapshots[2])
})
