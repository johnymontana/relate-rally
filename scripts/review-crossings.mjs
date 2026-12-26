// Local audit of source features, never run at race time.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { openSpatial } from '@johnymontana/spatially-relate'
import { reviewed } from '../src/geo/structures.js'
import { decodeNetwork } from '../src/geo/network.js'
import { decodeTurini, sampleHeight } from '../src/geo/terrain.js'

const file = (path) => new Blob([readFileSync(new URL('../public/geo/' + path, import.meta.url))])
const ways = await decodeNetwork(file('roads.json.gz'))
const terrain = await decodeTurini(file('turini.dem'))
const bytes = (spec) => readFileSync(new URL(import.meta.resolve(spec)))
const store = await openSpatial({
  relateWasm: bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: bytes('@johnymontana/spatially-relate/spatial.wasm'),
  ontology: false,
})
const roads = JSON.parse(readFileSync(process.argv[2])).features
const water = JSON.parse(readFileSync(process.argv[3])).features
const get = (list, id) => list.find((f) => f.properties.cleabs === id)
const local = ([x, y]) => [(x - 7.41) * 80200, (y - 43.96) * 111132]
const feature = (f) => ({
  id: f.properties.cleabs,
  frame: 'moulinet',
  geom: 'LINESTRING(' + f.geometry.coordinates.map((p) => local(p).join(' ')).join(',') + ')',
})
try {
  for (const s of reviewed) {
    const way = ways.find((w) => w.wayId === s.way)
    for (const [i, e] of s.ends.entries()) {
      assert.deepEqual(i ? way.line.at(-1) : way.line[0], e.slice(0, 2))
      assert.ok(Math.abs(sampleHeight(terrain, ...e) - e[2]) < 0.01)
    }
    const source = get(roads, s.id)
    const level = Number(source.properties.position_par_rapport_au_sol)
    assert.equal(level, s.kind === 'bridge' ? 1 : -1)
    if (s.kind === 'tunnel') {
      assert.ok(source.geometry.coordinates.every((p) => p[2] === -1000))
      console.log(s.id, 'Tunnel, Z missing. Using separate portal controls.')
      continue
    }
    const hydro = get(water, s.lower)
    const hits = store.overlay({ routes: [feature(source)], targets: [feature(hydro)], toleranceM: 0.01 })
    assert.equal(hits.length, 1)
    const [hit] = hits
    assert.equal(hit.kind, 'crossing')
    const window = {
      startM: 0,
      endM: hit.lengthM,
      source: 'IGN BD TOPO',
      method: 'reviewed relative position',
    }
    const input = {
      pair: [s.id, s.lower],
      occurrence: hit.occurrence,
      atM: hit.startM,
      lengthM: hit.lengthM,
      toleranceM: 0.01,
      assertions: [
        {
          ...window,
          id: 'deck',
          subject: s.id,
          structure: s.kind,
          level: { system: 'local ground', value: level },
        },
        {
          ...window,
          id: 'stream',
          subject: s.lower,
          context: 'water',
          level: { system: 'local ground', value: 0 },
        },
      ],
    }
    const result = store.assessCrossing(input)
    const road = result.pair.indexOf(s.id)
    assert.equal(result.structures[road].known, 'bridge')
    assert.deepEqual(result.warnings, [])
    assert.equal(result.vertical, road === 0 ? 'firstAbove' : 'secondAbove')
    const conflicting = store.assessCrossing({
      ...input,
      assertions: [...input.assertions, { ...input.assertions[0], id: 'disputed', structure: 'ford' }],
    })
    assert.equal(conflicting.structures[road], 'conflict')
    console.log(s.id, hit.startM, hit.lengthM, result.topology, result.vertical, conflicting.warnings)
  }
} finally {
  await store.close()
}
