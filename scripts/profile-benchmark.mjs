import { readFileSync } from 'node:fs'
import init from '@relate/relate-wasm'
import { project } from '../src/drive.js'
import { decodeNetwork, prepareNetwork } from '../src/geo/network.js'
import { decodeTurini } from '../src/geo/terrain.js'
import { approach } from '../src/geo/m70.js'
import { planCourse } from '../src/graph/planner.js'
import { adaptive, metrics } from '../src/geo/profile-fit.js'
import { profileGrid } from '../src/geo/profile-grid.js'
import { sampleProfile } from '../src/geo/profile-raster.js'
const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
await init({ module_or_path: wasm('@relate/relate-wasm/relate_bg.wasm') })
const blob = (file) => new Blob([readFileSync('public/geo/' + file)])
const terrain = await decodeTurini(blob('turini.dem')),
  ways = await decodeNetwork(blob('roads.json.gz'))
const [w, s, e, n] = approach
const course = planCourse(
  prepareNetwork(
    ways,
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
    ],
    terrain,
  ),
  terrain,
  { surface: 'asphalt', elevation: 'uphill' },
)
const geo = project(course.route, true)
import { openSpatial } from '@johnymontana/spatially-relate'
import support from '../src/geo/width-support.json' with { type: 'json' }
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const raw = readFileSync(process.argv[2])
assert.equal(createHash('sha256').update(raw).digest('hex'), support.survey)
const surveyed = new Set(support.spans.map((r) => r.id))
const controls = JSON.parse(raw)
  .features.filter((f) => surveyed.has(f.properties.cleabs))
  .flatMap((f) => f.geometry.coordinates)
  .filter((p) => Number.isFinite(p[2]) && p[2] > 0)
const unique = [...new Map(controls.map((p) => [p.join(','), p])).values()]
const ground = wasm('@johnymontana/spatially-relate/raster.wasm')
const db = await openSpatial({
  relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
  ontology: false,
})
try {
  const projection = db.project(
    { frame: 'rally', geometry: { type: 'LineString', coordinates: geo.points.map((p) => [p.x, -p.z]) } },
    unique.map(([u, v]) => ({ at: [(u - geo.lon) * geo.sx, (v - geo.lat) * geo.sz] })),
    3,
  )
  const supported = projection.flatMap(({ candidates }, i) => {
    const p = candidates[0]
    if (!p || candidates.some((c) => Math.abs(p.distanceM - c.distanceM) > 10)) return []
    return [{ at: p.distanceM, height: unique[i][2] }]
  })
  function errors(points) {
    const chain = [0]
    for (let i = 1; i < points.length; i++)
      chain.push(chain.at(-1) + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z))
    const diffs = supported
      .map(({ at, height }) => {
        let i = 1
        while (i + 1 < chain.length && chain[i] < at) i++
        const t = (at - chain[i - 1]) / (chain[i] - chain[i - 1])
        return Math.abs(geo.alt + points[i - 1].y * (1 - t) + points[i].y * t - height)
      })
      .sort((a, b) => a - b)
    if (!diffs.length) throw Error('No matching controls')
    return {
      count: diffs.length,
      mean: diffs.reduce((a, b) => a + b) / diffs.length,
      p95: diffs[Math.ceil(0.95 * diffs.length) - 1],
      max: diffs.at(-1),
    }
  }
  console.log('Standard', metrics(geo.points), errors(geo.points))
  for (let i = 0; i < 2; i++) {
    const start = performance.now()
    const next = adaptive(geo)
    const grid = profileGrid(next, terrain)
    const fit = await sampleProfile(next, grid, ground)
    console.log({
      elapsedMs: performance.now() - start,
      tiles: grid.tiles.size,
      points: next.points.length,
      usage: fit.usage,
      fitted: fit.metrics,
      residuals: errors(fit.points),
      methods: fit.ranges.reduce(
        (m, r) => ({ ...m, [r.method]: (m[r.method] ?? 0) + r.last - r.first + 1 }),
        {},
      ),
    })
  }
} finally {
  db.close()
}
