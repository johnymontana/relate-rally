import init from '@relate/relate-wasm'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { providerNetwork, readTransportation } from './transportation.js'
import { planCourse } from '../graph/planner.js'

await init({
  module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})
const ring = [
  [-0.004, -0.004],
  [0.004, -0.004],
  [0.004, 0.004],
  [-0.004, 0.004],
]
const terrain = { bounds: [-0.01, -0.01, 0.01, 0.01], width: 2, height: 2, data: new Float32Array(4) }
const line = [
  [-0.005, 0],
  [0, 0],
  [0.005, 0],
]
const rule = (local, value) => ({ local, applies: true, rule: { value } })

function segment(id, points, start, end, fields = {}, car = true) {
  const rows = ['forward', 'backward'].map((direction) => {
    const back = direction === 'backward'
    const coords = back ? points.toReversed() : points
    const local = Object.fromEntries(
      Object.entries(fields).map(([k, values]) => [
        k,
        values.map((r) => ({ ...r, local: back ? [1 - r.local[1], 1 - r.local[0]] : r.local })),
      ]),
    )
    return {
      start: back ? end : start,
      end: back ? start : end,
      arc: {
        sourceKey: id,
        sourceStart: 0,
        sourceEnd: 1,
        sourceDirection: direction,
        class: 'tertiary',
        car,
        geom: 'LINESTRING(' + coords.map((p) => p.join(' ')).join(',') + ')',
        roadIntervals: JSON.stringify({ version: 1, direction, source: [0, 1], fields: local }),
      },
    }
  })
  return {
    rows,
    ref: {
      id,
      version: 2,
      connectors: [
        { at: 0, connector_id: start },
        { at: 1, connector_id: end },
      ],
    },
  }
}

function source(...roads) {
  return {
    provider: 'overture',
    rows: roads.flatMap((r) => r.rows),
    references: {
      segments: roads.map((r) => r.ref),
      connectors: [...new Set(roads.flatMap((r) => r.ref.connectors.map((c) => c.connector_id)))],
    },
    details: { pieces: roads.length, closedPieces: 0 },
  }
}
const network = (...roads) => providerNetwork(source(...roads), ring, terrain)
function route(n, a, b) {
  const steps = [a, b].map((vertex) => ({ vertex }))
  return planCourse({ ...n, steps }, terrain, {})
}
function endpoints(n) {
  return [
    n.nodes.reduce((a, b) => (a.lon < b.lon ? a : b)).id,
    n.nodes.reduce((a, b) => (a.lon > b.lon ? a : b)).id,
  ]
}

test('outside endpoints, partial observations, one-way access and reverse visits retain physical metres', () => {
  const road = segment('main', line, 'a', 'b', {
    width: [rule([0.25, 0.5], 5.5)],
    roadSurface: [rule([0.5, 0.75], 'dirt')],
  })
  road.rows[0].arc.car = false
  const n = network(road)
  const [a, b] = endpoints(n)
  const f = route(n, a, b),
    r = route(n, b, a)
  assert.ok(Math.abs(f.length - 890.56) < 0.01)
  assert.ok(Math.abs(r.length - f.length) < 1e-6)
  assert.ok(Math.abs(n.edges.reduce((m, e) => m + e.meters, 0) - f.length) < 1e-6)
  for (const [i, visit] of f.visits.entries()) {
    const reverse = r.visits.at(-1 - i)
    const mid = (visit.from + visit.to) / 2
    assert.equal(visit.way, 'main')
    assert.equal(visit.from, reverse.to)
    assert.equal(visit.to, reverse.from)
    assert.equal(visit.carriageway, mid > 0.25 && mid < 0.5 ? 5.5 : undefined)
    assert.equal(visit.carriageway, reverse.carriageway)
    assert.equal(visit.surface, mid > 0.5 && mid < 0.75 ? 'dirt' : 'asphalt')
    assert.equal(visit.surface, reverse.surface)
    assert.equal(visit.inferred, !(mid > 0.5 && mid < 0.75))
    assert.deepEqual(JSON.parse(n.edges[visit.link].transport).directions, ['backward'])
  }
  assert.ok(Math.abs(f.visits[0].from - 0.1) < 1e-7)
  assert.ok(Math.abs(f.visits.at(-1).to - 0.9) < 1e-7)
  road.rows.shift()
  assert.deepEqual(network(road), n)
})

test('labelled crossing controls use authoritative identity, including parallel links', () => {
  const top = segment('bridge', line, 'west', 'east', {
    level: [rule([0, 1], 1)],
    roadFlags: [{ local: [0, 1], applies: true, rule: { values: ['is_bridge'] } }],
  })
  const lower = segment(
    'below',
    [
      [0, -0.005],
      [0, 0],
      [0, 0.005],
    ],
    'south',
    'north',
  )
  const split = network(top, lower)
  assert.throws(() => route(split, 0, split.nodes.at(-1).id), /cannot reach/)
  assert.ok(split.edges.filter((e) => e.wayId === 'bridge').every((e) => e.level === 1))
  const west = segment(
    'in',
    [
      [-0.003, 0],
      [0, 0],
    ],
    'w',
    'c',
  )
  const north = segment(
    'out',
    [
      [0, 0],
      [0, 0.003],
    ],
    'c',
    'n',
  )
  const together = network(west, north)
  const ids = together.nodes.filter((n) => ['c/w', 'c/n'].includes(n.key)).map((n) => n.id)
  assert.ok(route(together, ...ids).length > 600)
  const falseTouch = network(
    west,
    segment(
      'out',
      [
        [0, 0],
        [0, 0.003],
      ],
      'other',
      'n',
    ),
  )
  assert.throws(() => route(falseTouch, 0, falseTouch.nodes.at(-1).id), /cannot reach/)
  const twin = segment(
    'parallel',
    [
      [-0.003, 0],
      [0, 0],
    ],
    'w',
    'c',
  )
  assert.equal(new Set(network(west, twin).edges.map((e) => e.wayId)).size, 2)
  assert.deepEqual(network(north, west), together)
})

test('missing references, importer loss, mixed providers and malformed arcs fail explicitly', async () => {
  const input = source(segment('road', line, 'a', 'b'))
  input.references.connectors.pop()
  await assert.rejects(readTransportation(null, input), /missing connector b/)
  input.references.connectors.push('b')
  const bad = { run: async () => ({ details: { lostPieces: 1, missingConnectorRefs: 0 } }) }
  await assert.rejects(readTransportation(bad, input), /lost pieces/)
  assert.throws(() => providerNetwork({ ...input, ways: [] }, ring, terrain), /exactly one/)
  assert.throws(() => providerNetwork({ ...input, rows: [] }, ring, terrain), /piece count mismatch/)
  input.rows[1].start = 'wrong'
  assert.throws(() => providerNetwork(input, ring, terrain), /reverse connector/)
})

test('car exclusions and private subintervals leave gaps while a conditional foot ban stays separate', () => {
  const access = [
    { local: [0, 0.2], applies: true, rule: { access_type: 'denied', when: { mode: ['foot'] } } },
    {
      local: [0.4, 0.6],
      applies: true,
      rule: { access_type: 'allowed', when: { recognized: ['as_private'] } },
    },
  ]
  const n = network(
    segment('private', line, 'a', 'b', { access }),
    segment('path', line, 'c', 'd', {}, false),
  )
  assert.equal(n.diagnostics.restricted, 1)
  assert.equal(n.diagnostics.nonMotor, 1)
  assert.ok(n.edges.every((e) => e.wayId === 'private' && (e.startFraction >= 0.6 || e.endFraction <= 0.4)))
  assert.throws(() => route(n, ...endpoints(n)), /cannot reach/)
})
