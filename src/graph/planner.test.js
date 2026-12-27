import { readFile } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import init from '@relate/relate-wasm'
import { prepareNetwork } from '../geo/network.js'
import { coursePreferences, planCourse } from './planner.js'
import { reverseSurfaces } from './course.js'

const wasm = new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))
await init({ module_or_path: await readFile(wasm) })

// Synthetic roads near the equator, expressed in metres for legibility.
// Each elevation cell centre is exactly 100 m from its neighbours.
const at = ([x, y]) => [x / 111320, y / 111132]
const ring = [
  [-50, -50],
  [2050, -50],
  [2050, 1050],
  [-50, 1050],
].map(at)
function dem(height = () => 0) {
  const row = Array.from({ length: 21 }, (_, i) => height(100 * i))
  return {
    bounds: [...ring[0], ...ring[2]],
    width: row.length,
    height: 2,
    data: Float32Array.from([...row, ...row]),
  }
}
const way = (line, surface = 'asphalt', name = 'Test road') => ({ line: line.map(at), surface, name })
function plan(roads, prefs, terrain = dem()) {
  return planCourse(prepareNetwork(roads, ring, terrain), terrain, prefs)
}

test('Cypher chooses a longer gravel branch of a diamond when both end roads are required', () => {
  const roads = [
    way([
      [0, 0],
      [300, 0],
    ]),
    way([
      [300, 0],
      [700, 0],
    ]),
    way(
      [
        [300, 0],
        [500, 150],
        [700, 0],
      ],
      'gravel',
    ),
    way([
      [700, 0],
      [1000, 0],
    ]),
  ]
  const paved = plan(roads, { distance: 1000, surface: 'asphalt' })
  assert.ok(paved.route.every((p) => p[1] === 0))
  assert.equal(paved.match.surfaces.asphalt, 1)
  const mixed = plan(roads, { distance: 1100, surface: 'gravel' })
  assert.equal(mixed.network.edges, 9)
  assert.equal(mixed.network.nodes, 9)
  assert.ok(mixed.network.candidates > 2)
  assert.ok(Math.abs(mixed.length - 1100) < 0.01)
  assert.ok(mixed.route.some((p) => Math.abs(p[1] * 111132 - 150) < 0.01))
  assert.ok(Math.abs(mixed.match.surfaces.gravel - 500 / 1100) < 1e-5)
  assert.deepEqual(
    mixed.surfaceSpans.map((s) => s.surface),
    ['asphalt', 'gravel', 'asphalt'],
  )
  assert.ok(Math.abs(mixed.surfaceSpans[0].end - 300 / 1100) < 1e-5)
  assert.equal(mixed.surfaceSpans.at(-1).end, 1)
})

test('target distance clips the final link and leaves disconnected short roads in Relate', () => {
  const roads = [
    way([
      [0, 0],
      [2000, 0],
    ]),
    way(
      [
        [0, 100],
        [200, 100],
      ],
      'dirt',
    ),
  ]
  for (const distance of [500, 1750]) {
    const result = plan(roads, { distance, surface: 'dirt' })
    assert.equal(result.network.edges, 11)
    assert.equal(result.network.nodes, 13)
    assert.equal(result.length, distance)
    assert.equal(result.match.surfaces.dirt, 0)
    assert.equal(result.surface, 'asphalt')
    assert.ok(result.route.every((p) => p[1] === 0))
  }
  assert.equal(plan([roads[1]], {}), null)
})

test('ranking rewards metres of requested surface over a short, isolated 100% match', () => {
  const short = way(
    [
      [0, 100],
      [500, 100],
    ],
    'gravel',
  )
  const start = way(
    [
      [0, 0],
      [750, 0],
    ],
    'gravel',
  )
  const end = way([
    [750, 0],
    [2000, 0],
  ])
  const stage = plan([short, start, end], { distance: 2000, surface: 'gravel' })
  assert.equal(stage.length, 2000)
  assert.equal(stage.match.surfaces.gravel, 0.375)
  const reversed = reverseSurfaces(stage.surfaceSpans)
  assert.equal(reversed[0].surface, stage.surfaceSpans[1].surface)
  assert.equal(reversed[0].end, 1 - stage.surfaceSpans[0].end)
  assert.equal(reversed.at(-1).end, 1)
})

test('the same DEM gives distinct uphill, downhill, rolling and flat courses', () => {
  const terrain = dem((x) => Math.max(0, 35 - Math.abs(x - 500) * 0.07))
  const roads = [
    way([
      [0, 0],
      [2000, 0],
    ]),
  ]
  for (const elevation of ['uphill', 'downhill', 'rolling', 'flat']) {
    const result = plan(roads, { distance: 600, elevation }, terrain)
    assert.equal(result.match.elevation, elevation)
    assert.equal(result.length, 600)
    const { climb, descent } = result.match
    if (elevation === 'uphill') assert.ok(climb - descent > 20)
    if (elevation === 'downhill') assert.ok(descent - climb > 20)
    if (elevation === 'rolling') assert.ok(climb > 10 && descent > 10)
    if (elevation === 'flat') assert.ok(climb + descent < 1)
  }
})

test('weighted pace calls distinguish straight, single-bend and technical roads of equal length', () => {
  const roads = [
    way(
      [
        [0, 0],
        [600, 0],
      ],
      'asphalt',
      'easy',
    ),
    way(
      [
        [0, 100],
        [300, 100],
        [300, 400],
      ],
      'asphalt',
      'moderate',
    ),
    way(
      [
        [0, 500],
        [100, 500],
        [100, 600],
        [200, 600],
        [200, 700],
        [300, 700],
        [300, 800],
      ],
      'asphalt',
      'hard',
    ),
  ]
  for (const difficulty of ['easy', 'moderate', 'hard']) {
    const result = plan(roads, { distance: 600, difficulty })
    assert.equal(result.match.difficulty, difficulty)
    assert.equal(result.name, difficulty)
    assert.ok(Math.abs(result.length - 600) < 0.01)
  }
})

test('preferences default to any and reject unrecognized options', () => {
  assert.deepEqual(coursePreferences(), { distance: 0, elevation: 'any', surface: 'any', difficulty: 'any' })
  for (const input of [
    { distance: 299 },
    { distance: 8001 },
    { distance: NaN },
    { elevation: 'sky' },
    { difficulty: '1' },
    { surface: 'sand' },
  ])
    assert.throws(() => coursePreferences(input))
})

test('the selected directed links retain the original way fractions after polygon and distance clipping', () => {
  const road = {
    ...way([
      [-250, 0],
      [2250, 0],
    ]),
    wayId: 123,
  }
  const network = prepareNetwork([road], ring, dem())
  assert.ok(Math.abs(network.edges[0].startFraction - 0.08) < 1e-8)
  assert.ok(Math.abs(network.edges.at(-1).endFraction - 0.92) < 1e-8)
  const { visits, route, length } = planCourse(network, dem(), { distance: 533 })
  assert.equal(length, 533)
  for (const [i, v] of visits.entries()) {
    assert.equal(v.first, i ? visits[i - 1].last : 0)
    assert.equal(v.way, 123)
    assert.ok(Math.abs(v.from * 2500 - 250 - route[v.first][0] * 111320) < 0.001)
    assert.ok(Math.abs(v.to * 2500 - 250 - route[v.last][0] * 111320) < 0.001)
  }
  const final = visits.at(-1)
  assert.equal(final.last, route.length - 1)
  assert.ok(final.planarEnd - final.planarStart < network.edges[final.link].meters)
})

test('equivalent routes prefer supported surface metres and retain raw tags on the winner', () => {
  const unknown = {
    ...way([
      [0, 0],
      [1000, 0],
    ]),
    wayId: 1,
    inferredSurface: true,
    surfaceEvidence: 'unsupported',
    rawSurface: 'strange',
  }
  const known = {
    ...way([
      [0, 100],
      [1000, 100],
    ]),
    wayId: 2,
    surfaceEvidence: 'mapped',
    rawSurface: 'concrete',
    surfaceClass: 'paved',
  }
  for (const roads of [
    [unknown, known],
    [known, unknown],
  ]) {
    const winner = plan(roads, { surface: 'asphalt', distance: 800 })
    assert.ok(winner.visits.every((v) => v.way === 2 && v.rawSurface === 'concrete'))
  }
  assert.equal(plan([unknown], { surface: 'asphalt' }).visits[0].surfaceEvidence, 'unsupported')
})

test('comparison preserves the original diamond winner, explores another arm and charges only real shared metres', () => {
  const roads = [
    way([
      [0, 0],
      [300, 0],
    ]),
    way([
      [300, 0],
      [700, 0],
    ]),
    way(
      [
        [300, 0],
        [500, 150],
        [700, 0],
      ],
      'gravel',
    ),
    way([
      [700, 0],
      [1000, 0],
    ]),
  ]
  const options = { distance: 1000, surface: 'asphalt', compare: true }
  const choice = plan(roads, options)
  const original = plan(roads, { ...options, compare: false })
  assert.deepEqual(choice.route, original.route)
  assert.deepEqual(choice.alternatives, plan(roads, options).alternatives)
  assert.ok(choice.alternatives.length >= 1 && choice.alternatives.length <= 2)
  assert.ok(choice.alternatives.some((c) => c.route.some((p) => p[1] > 0.001)))
  for (const candidate of [choice, ...choice.alternatives]) {
    const { selection: s } = candidate
    assert.ok(Math.abs(s.loss - s.distanceLoss - s.elevationLoss - s.surfaceLoss - s.cornerLoss) < 1e-7)
    assert.ok(candidate.length >= 300 && candidate.length <= 1000.01)
    assert.ok(s.shared.every((m) => m <= 0.75 * candidate.length))
  }
})
test('comparison uses the physical interval union for reverse cuts, split spans and repeated visits', async () => {
  const { coverage, sharedMetres } = await import('./alternatives.js')
  const edges = [{ a: 7, b: 9, meters: 100 }]
  const a = coverage({ links: [0], vertices: [7, 9] }, edges, 75)
  const b = coverage({ links: [0], vertices: [9, 7] }, edges, 75)
  assert.equal(sharedMetres(a, b), 50)
  assert.equal(sharedMetres(b, a), 50)
  a.push({ ...a[0], start: 0.25, end: 0.45 }, { ...a[0], start: 0.35, end: 0.48 })
  assert.equal(sharedMetres(a, b), 50)
  assert.equal(sharedMetres(a, [{ ...a[0], key: '1' }]), 0)
  assert.equal(sharedMetres(a, [{ ...a[0], level: 1 }]), 0)
})
test('short spurs and opposite directions do not fill the shortlist in a valley', () => {
  const road = way([
    [0, 0],
    [500, 0],
    [1000, 0],
  ])
  assert.deepEqual(plan([road], { compare: true, distance: 350 }).alternatives, [])
  assert.deepEqual(
    plan(
      [
        road,
        way([
          [500, 0],
          [500, 40],
        ]),
      ],
      { compare: true },
    ).alternatives,
    [],
  )
})

test('opt-in goals rank a hairpin across links once and preserve default ordering with missing evidence', () => {
  const roads = [
    way(
      [
        [0, 0],
        [1000, 0],
      ],
      'asphalt',
      'Straight',
    ),
    way(
      [
        [0, 400],
        [450, 400],
        [490, 404],
      ],
      'asphalt',
      'Switchback',
    ),
    way(
      [
        [490, 404],
        [473, 423],
        [0, 435],
      ],
      'asphalt',
      'Switchback',
    ),
  ]
  const base = { distance: 900, compare: true }
  const original = plan(roads, base)
  assert.deepEqual(plan(roads, { ...base, goals: [] }), original)
  const unknown = plan(roads, { ...base, goals: ['forest', 'villages', 'scenic'] })
  assert.deepEqual(unknown.route, original.route)
  assert.equal(unknown.selection.goals.villages.known, 0)
  assert.equal(unknown.selection.goals.forest.known, 0)
  assert.equal(unknown.selection.goals.scenic.bonus, 0)
  const found = plan(roads, { ...base, goals: ['hairpins'] })
  assert.equal(found.name, 'Switchback')
  assert.equal(found.selection.goals.hairpins.count, 1)
  assert.equal(found.selection.goals.hairpins.ranges.length, 1)
  assert.ok(Math.abs(found.selection.base - found.selection.loss - 0.8 / 3) < 1e-7)
  assert.equal(found.length, 900)
})
