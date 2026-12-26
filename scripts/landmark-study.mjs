// Numerical feasibility only. Never generates a released building.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { pixel, triangulate } from '../src/geo/triangulation.js'
import { decodeTurini, sampleHeight } from '../src/geo/terrain.js'
import pack from '../src/geo/m70.json' with { type: 'json' }

const hotel = pack.buildings.find((b) => b.id === 'BATIMENT0000000328055978')
const terrain = await decodeTurini(
  new Blob([readFileSync(new URL('../public/geo/turini.dem', import.meta.url))]),
)
const ground = hotel.ring.map(([lon, lat]) => sampleHeight(terrain, lon, lat))
const [lon, lat] = hotel.place.point
const base = hotel.ring.map(([x, y]) => [
  (x - lon) * 111320 * Math.cos((lat * Math.PI) / 180),
  0,
  (lat - y) * 111132,
])
const top = base.map(([x, , z]) => [x, hotel.height, z])
// One wall, generated measurements. Test a noisy pair and a held-out third
// view near the lower side of the mountain. No assumption of real visibility.
const controls = [base[0], base[1], top[1], top[0]]
const camera = (x) => ({ eye: [x, 2, 36], look: [0, 6, 0], cx: 960, cy: 540, f: 1300, controlled: true })
const fit = [camera(-14), camera(8)],
  held = camera(0)
const norm = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))
const rows = controls.map((p, i) => {
  const solution = triangulate(
    fit.map((c, k) => ({
      camera: c,
      uv: pixel(c, p).map((v, j) => Math.round(v) + ((i + j + k) % 3) * 0.25 - 0.25),
    })),
  )
  assert.ok(solution)
  const projected = pixel(held, solution.point)
  return { ...solution, worldM: norm(solution.point, p), heldPx: norm(projected, pixel(held, p)) }
})
const dimensions = (points) => [norm(points[0], points[1]), norm(points[0], points[3])]
const truth = dimensions(controls)
const estimated = dimensions(rows.map((r) => r.point))
const max = (key) => Math.max(...rows.map((r) => r[key]))
const error = norm(estimated, truth)
assert.ok(error < 0.15 && max('heldPx') < 2 && max('worldM') < 0.1)
console.log(
  JSON.stringify(
    {
      id: hotel.id,
      source: 'synthetic',
      groundM: ground,
      controlM: truth,
      recoveredM: estimated,
      maxErrorM: max('worldM'),
      maxFitPx: max('errorPx'),
      maxHeldOutPx: max('heldPx'),
      minParallaxDeg: Math.min(...rows.map((r) => r.parallax)),
      decision: 'defer',
      deployedBytes: 0,
    },
    null,
    2,
  ),
)
