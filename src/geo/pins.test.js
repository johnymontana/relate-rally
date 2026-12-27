import test from 'node:test'
import assert from 'node:assert/strict'
import { constrain, reference, nearby, position, reverseRecipe } from './pins.js'
import { planCourse } from '../graph/planner.js'
import { prepareNetwork } from './network.js'
import { readFile } from 'node:fs/promises'
import { openSpatial } from '@johnymontana/spatially-relate'
const bytes = (id) => readFile(new URL(import.meta.resolve(id)))
const wasm = {
  relateWasm: await bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: await bytes('@johnymontana/spatially-relate/spatial.wasm'),
}
const store = await openSpatial({ ...wasm, ontology: false })

const at = (x, y = 0) => [x / 111320, y / 111132]
const terrain = { data: new Float32Array(4), width: 2, height: 2, bounds: [-1, -1, 1, 1] }
const edge = {
  wayId: 42,
  id: 0,
  a: 0,
  b: 1,
  line: [at(0), at(400), at(1000)],
  meters: 1000,
  startFraction: 0,
  endFraction: 1,
  name: 'Hill',
  surface: 'asphalt',
  level: 1,
  climb: 0,
  descent: 0,
}
const nodes = [0, 1000].map((x, id) => ({ id, lon: at(x)[0], lat: 0, elevation: 0 }))
const original = { nodes, edges: [edge] }
const pin = (edge, fraction) => ({ ref: reference(edge), fraction })
const recipe = { stops: [pin(edge, 0.25), pin(edge, 0.75)], excluded: [] }
test('fractional pins on one link keep exact half and source coordinates without trimming the required finish', () => {
  const network = constrain(original, terrain, recipe, store)
  assert.equal(nodes.length, 2)
  assert.equal(network.nodes.length, 4)
  const route = planCourse(network, terrain, { distance: 300, compare: true, goals: ['climb'] })
  assert.ok(Math.abs(route.length - 500) < 0.001)
  assert.equal(route.route[0][0], at(250)[0])
  assert.ok(Math.abs(route.route.at(-1)[0] - at(750)[0]) < 1e-12)
  assert.deepEqual([route.visits[0].from, route.visits.at(-1).to], [0.25, 0.75])
  assert.deepEqual(route.alternatives, [])
  const reverse = reverseRecipe(recipe)
  assert.deepEqual(reverseRecipe(reverse), recipe)
  const back = planCourse(constrain(original, terrain, reverse, store), terrain)
  assert.equal(back.visits[0].from, 0.75)
  assert.deepEqual(back.route.at(-1), route.route[0])
})
test('stacked roads remain separate and snapping enumerates both levels for review', () => {
  const lower = { ...edge, wayId: 41, level: 0, id: 1 }
  const choices = nearby(store, [edge, lower], at(500, 1), 12)
  assert.deepEqual(
    choices.map((c) => c.edge.level),
    [1, 0],
  )
  assert.equal(choices[0].metres, 1)
  assert.ok(Math.abs(position(store, edge, choices[0].fraction)[0] - at(500)[0]) < 1e-12)
  assert.throws(
    () => constrain({ ...original, edges: [lower] }, terrain, recipe, store),
    /changed or is ambiguous/,
  )
  assert.throws(
    () => constrain(original, terrain, { ...recipe, excluded: [reference(edge)] }, store),
    /Stop 1/,
  )
})
test('pin choices distinguish close visits on one bend and remove clamped ends on a straight', () => {
  const bend = { ...edge, line: [at(0), at(10), at(10, 2), at(0, 2)], meters: 22 }
  const snaps = nearby(store, [bend], at(6, 1), 2)
  assert.deepEqual(snaps.map((s) => Math.round(s.fraction * bend.meters)), [6, 16])
  assert.deepEqual(snaps.map((s) => s.metres), [1, 1])
  const straight = { ...edge, line: [0, 10, 20, 30, 40, 50].map((x) => at(x)), meters: 50 }
  const hits = nearby(store, [straight], at(20, 1))
  assert.deepEqual(hits.map((s) => s.fraction), [0.4])
})
test('a dense curve offers a single snap while a folded link keeps both directions', () => {
  const line = Array.from({ length: 64 }, (_, i) => {
    const angle = (i * Math.PI) / 63
    return at(20 * Math.cos(angle), 20 * Math.sin(angle))
  })
  const snaps = nearby(store, [{ ...edge, line, meters: 20 * Math.PI }], at(0, 1), 25)
  assert.equal(snaps.length, 1)
  assert.ok(Math.abs(snaps[0].fraction - 0.5) < 1e-7)
  const fold = { ...edge, line: [at(0), at(10), at(0, 2)], meters: 20.2 }
  assert.equal(nearby(store, [fold], at(5, 0), 2).length, 2)
})
const roads = [
  [1, at(0), at(300)],
  [2, at(300), at(700)],
  [3, at(300), at(500, 150), at(700)],
  [4, at(700), at(1000)],
  [5, at(0, 500), at(800, 500)],
].map(([wayId, ...line]) => ({ line, wayId }))
const area = prepareNetwork(roads, [at(-10, -10), at(-10, 600), at(1100, 600), at(1100, -10)], terrain)
const byId = (id) => area.edges.filter((e) => e.wayId === id)
const start = pin(byId(1)[0], 0),
  finish = pin(byId(4).at(-1), 1)
test('ordered legs respect a directed locked branch and exclusions in every scored option', () => {
  const lock = { ref: reference(byId(3)[1]), direction: 1 }
  const via = pin(byId(4)[0], 0.3)
  const input = { stops: [start, lock, via, finish], excluded: byId(2).map(reference) }
  const routed = planCourse(constrain(area, terrain, input, store), terrain, { compare: true, distance: 400 })
  assert.deepEqual(
    routed.ways.map((w) => w.id),
    [1, 3, 4],
  )
  assert.ok(routed.lockedMetres > 100)
  assert.ok(Math.abs(routed.length - 1100) < 0.01)
  for (const c of [routed, ...routed.alternatives])
    assert.ok(c.visits.some((v) => v.way === 3 && v.from < v.to) && !c.ways.some((w) => w.id === 2))
  const reversed = reverseRecipe(input)
  const back = planCourse(constrain(area, terrain, reversed, store), terrain)
  assert.deepEqual(
    back.ways.map((w) => w.id),
    [4, 3, 1],
  )
  assert.deepEqual(reverseRecipe(reversed), input)
})
test('unreachable via or blocked cut fails on the affected leg, with no unconstrained fallback', () => {
  for (const input of [
    { stops: [start, pin(byId(5)[0], 0.5), finish], excluded: [] },
    { stops: [start, finish], excluded: [...byId(2), ...byId(3)].map(reference) },
  ])
    assert.throws(() => planCourse(constrain(area, terrain, input, store), terrain), /Leg 1/)
})
test.after(() => store.close())

test('pinned comparison can vary a fork without moving a required finish or a locked approach', () => {
  const lock = { ref: reference(byId(1)[1]), direction: 1 }
  const input = { stops: [start, lock, finish], excluded: [] }
  const options = { compare: true, goals: ['hairpins'], distance: 500 }
  const route = planCourse(constrain(area, terrain, input, store), terrain, options)
  assert.equal(route.alternatives.length, 1)
  assert.ok(Math.abs(route.alternatives[0].selection.shared[0] - 600) < 0.01)
  for (const r of [route, ...route.alternatives]) {
    assert.equal(r.ways[0].id, 1)
    assert.ok(Math.abs(r.lockedMetres - 150) < 0.01)
    assert.ok(Math.abs(r.route.at(-1)[0] - at(1000)[0]) < 1e-10)
    assert.ok(r.length >= 999)
    assert.ok(r.selection.distanceLoss > 0)
  }
})
test('pinned length limits do not quietly shorten an overlong repeated drive or invent a longer one', () => {
  const stops = Array.from({ length: 10 }, (_, i) => pin(edge, i % 2))
  for (const input of [stops, [pin(edge, 0.25), pin(edge, 0.4)]])
    assert.throws(
      () =>
        planCourse(constrain(original, terrain, { stops: input, excluded: [] }, store), terrain, {
          distance: 600,
        }),
      /300 m to 8 km/,
    )
})
