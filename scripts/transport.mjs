// Local analysis only. No runtime provider switch or implicit network access.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { openSpatial } from '@johnymontana/spatially-relate'
import { decodeNetwork } from '../src/geo/network.js'
import { asWays } from '../src/geo/roads.js'
import { decodeTurini } from '../src/geo/terrain.js'
import { approach } from '../src/geo/m70.js'
import { distance } from '../src/geo/presets.js'
import { planCourse } from '../src/graph/planner.js'
import { providerNetwork, readTransportation } from '../src/geo/transportation.js'

const folder = process.argv[2]
const file = (name) => readFileSync(join(folder, name))
const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
const prefs = { distance: 2000, surface: 'asphalt', elevation: 'uphill' }
const mountain = await decodeTurini(new Blob([readFileSync('public/geo/turini.dem')]))
const town = [7.442, 43.873, 7.456, 43.881]

async function roads(region) {
  const segments = file(region + 'segment.parquet'),
    connectors = file(region + 'connector.parquet')
  const audit = file(region + '-references.json')
  const references = JSON.parse(audit)
  assert.deepEqual(
    [segments, connectors].map((b) => createHash('sha256').update(b).digest('hex')),
    references.sha256,
  )
  const start = performance.now()
  const store = await openSpatial({
    relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
    spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
    ontology: false,
  })
  let source
  try {
    source = await readTransportation(store, { segments, connectors, references })
  } finally {
    store.close()
  }
  const imported = performance.now()
  const osm = region === 'turini' ? readFileSync('public/geo/roads.json.gz') : file('sospel.json')
  const ways = region === 'turini' ? await decodeNetwork(new Blob([osm])) : asWays(JSON.parse(osm))
  console.log(
    JSON.stringify({
      region,
      osm: osm.length,
      osmMs: Math.round(performance.now() - imported),
      overture: segments.length + connectors.length,
      audit: audit.length,
      arcs: source.rows.length,
      importMs: Math.round(imported - start),
    }),
  )
  return [{ provider: 'osm', ways }, source]
}

function summary({ nodes, edges, diagnostics: d }) {
  const p = nodes.map((n) => n.id)
  function root(i) {
    while (p[i] !== i) i = p[i]
    return i
  }
  for (const { a, b } of edges) p[root(a)] = root(b)
  const total = (rows) => Math.round(rows.reduce((m, r) => m + r.meters, 0))
  const counts = new Map()
  for (const e of edges) counts.set(root(e.a), (counts.get(root(e.a)) ?? 0) + e.meters)
  return {
    components: counts.size,
    largest: Math.round(Math.max(0, ...counts.values())),
    metres: total(edges),
    width: total(edges.filter((e) => e.carriageway)),
    surface: total(edges.filter((e) => !e.inferredSurface)),
    ...(d && { ...d, omitted: d.omitted.length }),
  }
}

// Test the same control points independently of the graph's own sampling.
// Use unambiguous vertices within 10 cm and three widely separated pairs.
function controls([left, right], terrain) {
  const matches = []
  for (const a of left.nodes) {
    const point = [a.lon, a.lat]
    const other = right.nodes.filter((b) => distance(point, [b.lon, b.lat]) < 0.1)
    if (other.length === 1) matches.push({ point, ids: [a.id, other[0].id] })
  }
  const pairs = []
  for (const [i, a] of matches.entries())
    for (const b of matches.slice(i + 1)) {
      const m = distance(a.point, b.point)
      if (m >= 320) pairs.push({ a, b, m })
    }
  const used = new Set(),
    checks = []
  for (const { a, b } of pairs.sort((a, b) => b.m - a.m)) {
    if (used.has(a) || used.has(b)) continue
    used.add(a)
    used.add(b)
    const route = [left, right].map((network, i) => {
      const steps = [a, b].map((p) => ({ vertex: p.ids[i] }))
      try {
        return Math.round(planCourse({ ...network, steps }, terrain, prefs)?.length ?? 0)
      } catch (error) {
        if (!/cannot reach stop/.test(error.message)) throw error
        return 0
      }
    })
    checks.push([a.point, b.point, route])
    if (checks.length === 3) break
  }
  return checks
}

const turini = await roads('turini'),
  sospel = await roads('sospel')
for (const [name, bounds, sources, terrain] of [
  ['M70', approach, turini, mountain],
  ['Ridge', [7.351, 43.98, 7.373, 43.994], turini, mountain],
  ['Sospel', town, sospel, { bounds: town, width: 2, height: 2, data: new Float32Array(4) }],
]) {
  const [w, s, e, n] = bounds,
    ring = [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
    ]
  const networks = sources.map((source) => {
    const start = performance.now()
    const network = providerNetwork(source, ring, terrain)
    const result = planCourse(network, terrain, prefs)
    const ms = Math.round(performance.now() - start)
    console.log(
      JSON.stringify({
        name,
        provider: source.provider,
        ...summary(network),
        route: Math.round(result?.length ?? 0),
        ms,
      }),
    )
    return network
  })
  console.log(JSON.stringify(controls(networks, terrain)))
}
