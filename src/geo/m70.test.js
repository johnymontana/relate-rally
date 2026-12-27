import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import init from '@relate/relate-wasm'
import { decodeNetwork, prepareNetwork } from './network.js'
import { decodeTurini, sampleHeight } from './terrain.js'
import { planCourse } from '../graph/planner.js'
import { reverseSurfaces } from '../graph/course.js'
import { openStage } from '../graph/stage.js'
import { record } from '../graph/storage.js'
import { Drive, project, Road } from '../drive.js'
import { distance } from './presets.js'
import { approach, compilePilot, occupied, reversePilot } from './m70.js'
import { forestTrees, shell } from '../summit.js'
import reference from '../../tests/fixtures/ign-geos.json' with { type: 'json' }
import pack from './m70.json' with { type: 'json' }

const wasm = new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))
await init({ module_or_path: await readFile(wasm) })
const file = async (name) => new Blob([await readFile(new URL('../../public/geo/' + name, import.meta.url))])
const terrain = await decodeTurini(await file('turini.dem'))
const ways = await decodeNetwork(await file('roads.json.gz'))
function selection([w, s, e, n]) {
  const ring = [
    [w, s],
    [w, n],
    [e, n],
    [e, s],
  ]
  const course = planCourse(prepareNetwork(ways, ring, terrain), terrain, {
    surface: 'asphalt',
    elevation: 'uphill',
  })
  const geo = project(course.route)
  return { ...course, geo, points: geo.points, id: 'pilot-' + w, pilot: compilePilot(course, geo, pack) }
}
const course = selection(approach)
const hotel = 'BATIMENT0000000328055978'
function open(t, course, previous) {
  const g = openStage(course, previous)
  t.after(g.close)
  return g
}

test('two real planner selections have different lines and one summit landmark each', (t) => {
  const shorter = selection([7.386, ...approach.slice(1)])
  assert.ok(course.length - shorter.length > 150)
  assert.notDeepEqual(course.route[0], shorter.route[0])
  for (const c of [course, shorter]) {
    const graph = open(t, c)
    const baseline = open(t, { ...c, pilot: null })
    assert.equal(baseline.geography, null)
    assert.deepEqual(graph.points, baseline.points)
    assert.deepEqual(graph.profile(), baseline.profile())
    assert.deepEqual(graph.splits, baseline.splits)
    const { sections, landmarks, buildings } = graph.geography
    assert.equal(landmarks.length, 1)
    assert.equal(landmarks[0].id, hotel)
    assert.match(landmarks[0].name, /Les Chamois/)
    assert.equal(buildings.filter((b) => b.id === hotel).length, 1)
    const b = buildings.find((b) => b.id === hotel)
    assert.ok(occupied([b], ...b.place.point))
    assert.equal(sections[0].start, 0)
    assert.equal(sections.at(-1).end, graph.length)
    sections.forEach((s, i) => {
      assert.equal(s.seq, i)
      if (i) assert.equal(s.start, sections[i - 1].end)
      assert.ok(s.end > s.start && s.end - s.start <= 40.01)
    })
    assert.ok(sections.some((s) => s.cover === 'forest'))
    assert.ok(sections.some((s) => s.cover === 'open'))
  }
})

test('M70 mapped width at 20 stations, independent IGN road position controls and summit opening', (t) => {
  const graph = open(t, course)
  const road = new Road(graph, course.surface)
  const normal = new Road(open(t, { ...course, pilot: null }), course.surface)
  // These are checks of the field transfer, not independent width surveys.
  for (let s = 25; s < 1000; s += 50) {
    assert.equal(road.at(s).width * 2, 5.5)
    assert.equal(normal.at(s).width * 2, 7.2)
  }
  const { lon, lat, sx, sz } = course.geo
  // Independent BD TOPO nearest centreline points, never used to fit the OSM line.
  const controls = [
    [25, 7.3842016, 43.98013],
    [75, 7.3847255, 43.980044],
    [175, 7.3857774, 43.9796579],
    [325, 7.3872367, 43.9803738],
    [425, 7.3876662, 43.9796759],
    [575, 7.3874848, 43.9784784],
    [625, 7.3881091, 43.9784796],
    [725, 7.3890447, 43.9789728],
    [875, 7.3904347, 43.9784325],
    [975, 7.3911792, 43.9777636],
  ]
  for (const [s, x, y] of controls) {
    const p = road.at(s)
    assert.ok(distance([lon + p.x / sx, lat - p.z / sz], [x, y]) < 2.5, 'control ' + s)
  }
  assert.ok(graph.geography.sections.some((s) => s.cover === 'open' && Math.abs(s.start - 928) < 3))
  assert.ok(Math.abs(road.widths[1].m - 1006) < 3)
  assert.equal(road.at(1020).width, 3.6)
  for (const [model, off] of [
    [road, true],
    [normal, false],
  ]) {
    const car = new Drive(model)
    car.reset(75)
    car.d = 2.6
    car.step({ gas: 0, brake: 0, side: 0 }, 1 / 120)
    assert.equal(car.off, off)
    assert.ok(Math.abs(car.d) <= model.widthAt(car.s) - 0.32)
  }
})

test('both orientations rebuild the same physical features and preserve their own records', async (t) => {
  const graph = open(t, course)
  const a = new Road(graph, course.surface)
  const reversed = {
    ...course,
    id: course.id + '-reverse',
    pilot: reversePilot(course.pilot),
    points: project(course.route.slice().reverse()).points,
    surfaceSpans: reverseSurfaces(course.surfaceSpans),
  }
  const reverse = open(t, reversed)
  const b = new Road(reverse, course.surface)
  assert.equal(reverse.geography.landmarks[0].id, hotel)
  for (let f = 0; f <= 1; f += 0.001)
    assert.ok(Math.abs(a.widthAt(f * a.length) - b.widthAt((1 - f) * b.length)) < 0.002)
  assert.deepEqual(reversePilot(reversed.pilot).buildings, course.pilot.buildings)
  for (const [c, g, time] of [
    [course, graph, 81],
    [reversed, reverse, 85],
  ]) {
    assert.equal(await g.finish(time, [30, 55]), true)
    const reopened = open(t, structuredClone(c), await record(c.id))
    assert.equal(reopened.best, time)
    assert.deepEqual(reopened.bestSplits, [30, 55])
    assert.deepEqual(reopened.geography, g.geography)
  }
})

test('optional layers fail independently and unrelated or simulated roads stay on the base path', (t) => {
  assert.equal(compilePilot({ ...course, fictional: true }, course.geo, pack), null)
  assert.equal(compilePilot({ ...course, ways: [{ id: 123 }] }, course.geo, pack), null)
  assert.equal(compilePilot(course, course.geo, null), null)
  for (const missing of ['buildings', 'heights']) {
    const pilot = compilePilot(course, course.geo, { ...pack, [missing]: undefined })
    const g = open(t, { ...course, pilot })
    assert.equal(new Road(g, course.surface).widthAt(30), 2.75)
    if (missing === 'buildings') assert.deepEqual(g.geography.landmarks, [])
    else assert.ok(g.geography.sections.every((s) => s.cover === 'unknown'))
  }
})

test('the summit scene uses unique grounded footprints and excludes canopy from the pavement', (t) => {
  const g = open(t, course)
  const { geo } = course
  const road = new Road(g, course.surface)
  const { buildings } = g.geography
  assert.equal(buildings.length, new Set(buildings.map((b) => b.id)).size)
  function ground(x, z) {
    const y = sampleHeight(terrain, geo.lon + x / geo.sx, geo.lat - z / geo.sz) - geo.alt
    let d = Infinity,
      width = 0
    for (const p of road.samples) {
      const gap = (x - p.x) ** 2 + (z - p.z) ** 2
      if (gap < d) {
        d = gap
        width = road.widthAt(p.d)
      }
    }
    return { y, d: Math.sqrt(d), width }
  }
  for (const b of buildings) {
    const ring = b.ring.map(([x, y]) => [(x - geo.lon) * geo.sx, (geo.lat - y) * geo.sz])
    const { walls, roof, top } = shell(ring, ground, b.height)
    walls.computeBoundingBox()
    for (const [x, z] of ring) {
      const { y } = ground(x, z)
      assert.ok(walls.boundingBox.min.y < y && top > y)
    }
    walls.dispose()
    roof.dispose()
  }
  const trees = forestTrees(g.geography, geo, ground)
  assert.ok(trees.length > 0)
  for (const { x, z, width } of trees) {
    const p = ground(x, z)
    assert.ok(p.d >= p.width + width / 2 + 1)
    assert.equal(occupied(buildings, geo.lon + x / geo.sx, geo.lat - z / geo.sz, width / 2), false)
  }
})

test('spatially-relate enriches the M70 graph without changing the road or requiring a rerun on reload', async (t) => {
  const { joinFootprints, sectionLines } = await import('./footprints.js')
  const { associate } = await import('./proximity.js')
  const lines = sectionLines(course.geo, course.pilot.sections)
  const { groundZones } = await import('./cover.js')
  const { openingLayers } = await import('./encounters.js')
  const { occupancy } = await import('./occupancy.js')
  const { rows, stations, openings } = await joinFootprints(
    lines,
    pack.buildings,
    {
      relateWasm: await readFile(wasm),
      localWasm: await readFile(new URL(import.meta.resolve('@johnymontana/spatially-relate/local.wasm'))),
      spatialWasm: await readFile(
        new URL(import.meta.resolve('@johnymontana/spatially-relate/spatial.wasm')),
      ),
    },
    course.geo,
  )
  assert.equal(stations[0].building, hotel)
  assert.ok(stations[0].at > 0.45 && stations[0].at < 0.75)
  assert.equal(lines.length, 61)
  assert.equal(rows.length, 152)
  // GEOS uses a local constant metric scale. Compare every pair within 2 cm.
  const actual = new Map(rows.map((r) => [r.section + '/' + r.building, r.distanceM]))
  assert.equal(actual.size, reference.pairs.length)
  for (const [seq, id, metres] of reference.pairs) {
    const key = seq + '/' + id
    assert.ok(Math.abs(actual.get(key) - metres) < 0.02, 'GEOS mismatch at ' + key)
  }
  const buildings = associate(pack.buildings, lines.length, rows)
  assert.equal(buildings.length, 7)
  const pilot = { ...course.pilot, buildings, proximity: 'footprint' }
  const original = open(t, course)
  const graph = open(t, { ...course, pilot })
  const [place] = graph.geography.landmarks
  assert.equal(place.id, hotel)
  assert.ok(Math.abs(place.distanceM - 11.97) < 0.05)
  assert.equal(original.geography.landmarks[0].distanceM, null)
  assert.deepEqual(graph.points, original.points)
  assert.deepEqual(graph.splits, original.splits)
  assert.deepEqual(graph.geography.sections, original.geography.sections)
  const reversed = reversePilot(pilot)
  assert.deepEqual(reversePilot(reversed).buildings, buildings)
  const reverse = open(t, { ...course, pilot: structuredClone(reversed), points: course.points.toReversed() })
  const [back] = reverse.geography.landmarks
  assert.equal(back.distanceM, place.distanceM)
  assert.ok(Math.abs(back.start - (graph.length - place.end)) < 1e-6)
  for (const b of reversed.buildings) {
    for (let i = 0; i < b.near.length; i++) {
      const seq = lines.length - 1 - b.near[i]
      const row = rows.find((r) => r.building === b.id && r.section === String(seq))
      assert.equal(row.distanceM, b.distances[i])
    }
  }
})

test('directional raster estimates at the summit remain separate from confirmed sightings', async (t) => {
  const { sightGrid } = await import('./sight.js')
  const { evaluateViews } = await import('./visibility.js')
  const { courseFacts } = await import('../graph/facts.js')
  const grid = sightGrid(course.geo, terrain, pack.buildings)
  const binary = await readFile(new URL(import.meta.resolve('@johnymontana/spatially-relate/raster.wasm')))
  const { views } = await evaluateViews(course.geo, pack.buildings, grid, binary, pack)
  assert.ok(views.length > 0)
  const facts = courseFacts(course, course.geo, course.pilot)
  facts.views = views
  const g = open(t, { ...course, facts })
  assert.deepEqual(g.geography.cues, [])
  assert.ok(g.geography.estimates.length > 0)
  const line = (m, graph = g) => graph.geography.sightLines.find((v) => v.start <= m && v.end > m)
  assert.equal(line(850).state, 'blocked')
  assert.equal(line(915).reason, 'canopy')
  assert.equal(line(936).state, 'visible')
  assert.equal(line(945).state, 'visible')
  assert.equal(line(955).reason, 'angularSize')
  assert.equal(line(991), undefined)
  assert.ok(!g.geography.estimates.some((v) => v.start <= 850 && v.end > 850))
  const { reverseFacts } = await import('../graph/facts.js')
  const r = open(t, {
    ...course,
    points: course.points.toReversed(),
    facts: reverseFacts(facts),
    pilot: reversePilot(course.pilot),
    surfaceSpans: reverseSurfaces(course.surfaceSpans),
  })
  assert.equal(line(r.length - 991, r).state, 'visible')
  assert.equal(line(r.length - 936, r), undefined)
  assert.deepEqual(r.geography.cues, [])
})

test('calibrated summit sections share the frozen driving line and agree with GEOS after reversal and reload', async (t) => {
  const { calibrate } = await import('./references.js')
  const { joinFootprints, sectionLines } = await import('./footprints.js')
  const { associate } = await import('./proximity.js')
  const { courseFacts, reverseFacts } = await import('../graph/facts.js')
  const geo = project(course.route, true)
  const draft = { ...course, geo, points: geo.points }
  calibrate(draft, geo)
  const pilot = compilePilot(draft, geo, pack)
  const lines = sectionLines(geo, pilot.sections)
  const { groundZones } = await import('./cover.js')
  const { openingLayers } = await import('./encounters.js')
  const { occupancy } = await import('./occupancy.js')
  const { rows, stations, openings, prepared } = await joinFootprints(
    lines,
    pack.buildings,
    {
      relateWasm: await readFile(wasm),
      localWasm: await readFile(new URL(import.meta.resolve('@johnymontana/spatially-relate/local.wasm'))),
      spatialWasm: await readFile(
        new URL(import.meta.resolve('@johnymontana/spatially-relate/spatial.wasm')),
      ),
    },
    geo,
    openingLayers(geo, groundZones(pilot)),
  )
  const geos = JSON.parse(
    await readFile(new URL('../../tests/fixtures/ign-calibrated.json', import.meta.url)),
  )
  const actual = new Map(rows.map((r) => [r.section + '/' + r.building, r.distanceM]))
  assert.equal(lines.length, 64)
  assert.equal(actual.size, geos.pairs.length)
  for (const [i, id, m] of geos.pairs) assert.ok(Math.abs(actual.get(i + '/' + id) - m) < 0.02)
  pilot.buildings = associate(prepared, lines.length, rows)
  const passes = pilot.buildings.find((b) => b.id === hotel).approaches
  assert.equal(passes.length, 1)
  const { start, closest, end } = passes[0]
  const length = draft.linear.anchors.at(-1)[1]
  assert.deepEqual([start, closest, end].map((f) => Math.round(f * length)), [845, 974, 1238])
  assert.ok(openings.some((o) => o.id === 'ign/turini/forecourt' && o.end > o.start))
  pilot.spatial = { stations, openings }
  const facts = courseFacts(draft, geo, pilot)
  const f = open(t, { ...draft, pilot, facts: JSON.parse(JSON.stringify(facts)) })
  const r = open(t, {
    ...draft,
    points: draft.points.toReversed(),
    surfaceSpans: reverseSurfaces(draft.surfaceSpans),
    pilot: reversePilot(pilot),
    facts: reverseFacts(facts),
  })
  assert.deepEqual(f.points, open(t, course).points)
  const forks = f.geography.roadside.filter((o) => o.kind === 'branch')
  assert.equal(forks.length, 4)
  assert.equal(forks.filter((o) => o.id.includes('/4716539478/')).length, 2)
  assert.ok(f.geography.roadside.some((o) => o.kind === 'parking'))
  for (const entry of forks) {
    const opposite = r.geography.roadside.find((o) => o.id === entry.id)
    assert.ok(Math.abs(entry.start + opposite.start - f.length) < 1e-6)
  }
  for (const graph of [f, r]) {
    const road = new Road(graph, draft.surface)
    const mask = occupancy(road, geo)
    const fork = graph.geography.roadside.find((o) => o.id.includes('/4716539478/'))
    assert.ok(mask.debug(fork.start).rejected.some((r) => r.kind === 'parking' || r.kind === 'branch'))
    assert.ok(mask.apron({ x: (7.3916029 - geo.lon) * geo.sx, z: (geo.lat - 43.9775666) * geo.sz }))
  }
  assert.equal(f.geography.sections[0].sourceStart, r.geography.sections.at(-1).sourceEnd)
  assert.equal(f.geography.landmarks[0].id, hotel)
  assert.equal(r.geography.landmarks[0].id, hotel)
})

test('the summit clearing, tree sides and height observations survive offline reversal', async (t) => {
  const { firstOpening, reverseSide } = await import('./cover.js')
  const { courseFacts, reverseFacts } = await import('../graph/facts.js')
  const original = courseFacts(course, course.geo, course.pilot)
  const facts = JSON.parse(JSON.stringify(original))
  const forward = open(t, { ...course, facts }).geography
  const reversed = open(t, {
    ...course,
    points: course.points.toReversed(),
    facts: reverseFacts(facts),
    pilot: reversePilot(course.pilot),
    surfaceSpans: reverseSurfaces(course.surfaceSpans),
  }).geography
  const opening = firstOpening(forward.sections)
  assert.ok(Math.abs(opening.start - 928) < 3)
  assert.ok(
    reversed.sections.some(
      (s) => s.cover === 'open' && Math.abs(s.end - (facts.length - opening.start)) < 0.001,
    ),
  )
  const metres = forward.coverMetres
  assert.ok(metres.open > 12 && metres.forest > 10 && metres.unknown > 100)
  assert.ok(Math.abs(metres.open + metres.forest + metres.unknown - facts.length) < 0.001)
  for (const key of Object.keys(metres)) assert.ok(Math.abs(metres[key] - reversed.coverMetres[key]) < 0.001)
  assert.ok(forward.forests.length)
  for (const f of forward.forests) {
    assert.ok(f.medianM >= 5 && f.p90M >= f.medianM)
    const back = reversed.forests.find((b) => Math.abs(facts.length - b.end - f.start) < 0.001)
    assert.equal(back.side, reverseSide(f.side))
    assert.equal(back.medianM, f.medianM)
  }
  const ground = (x, z) => ({ d: 100, width: 2.75, y: x + z })
  assert.deepEqual(forestTrees(forward, course.geo, ground), forestTrees(reversed, course.geo, ground))
})
