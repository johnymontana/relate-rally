import malmo from '../src/geo/malmo.json' with { type: 'json' }
import { measure } from '../src/graph/course.js'
// Build once, with the same projected driving samples and spatial WASM as the game.
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { joinFootprints, sectionLines } from '../src/geo/footprints.js'
import { defaultStage } from '../src/geo/index.js'
import { courseGeo } from '../src/drive.js'

const data = JSON.parse(await readFile(process.argv[2]))
const stage = await defaultStage('malmo')
const geo = courseGeo(stage)
if (geo.lon !== data.origin[0] || geo.lat !== data.origin[1]) throw Error('Mismatched Malmö origin')
const bytes = (id) => readFile(new URL(import.meta.resolve(id)))
const sections = sectionLines(
  geo,
  Array.from({ length: 24 }, (_, i) => ({ end: (i + 1) / 24 })),
)
const gps = (ring) => ring.map(([x, z]) => [geo.lon + x / geo.sx, geo.lat - z / geo.sz])
const footprints = data.buildings.map(({ id, ring, holes }) => ({
  id,
  ring: gps(ring),
  holes: holes.map(gps),
}))
const rows = await joinFootprints(sections, footprints, {
  relateWasm: await bytes('@relate/relate-wasm/relate_bg.wasm'),
  spatialWasm: await bytes('@johnymontana/spatially-relate/spatial.wasm'),
})
const index = new Map(data.buildings.map((b) => [b.id, b]))
for (const { building, distanceM } of rows) {
  const b = index.get(building)
  if (!b || !Number.isFinite(distanceM) || distanceM < 0) throw Error('Invalid footprint result')
  b.near = Math.min(b.near ?? Infinity, Math.round(distanceM * 10) / 10)
}
console.log(data.buildings.filter((b) => b.near != null).length, 'buildings within 100 m')
console.table(data.buildings.filter((b) => b.model).map(({ model, name, near }) => ({ model, name, near })))
const samples = measure(geo.points)
data.streets = malmo.streets.map(([i, name]) => {
  const [lon, lat] = malmo.route[i]
  const x = (lon - geo.lon) * geo.sx,
    z = (geo.lat - lat) * geo.sz
  const d = (p) => (p.x - x) ** 2 + (p.z - z) ** 2
  const sample = samples.reduce((a, b) => (d(a) < d(b) ? a : b))
  return [sample.meters, name]
})
data.stage = { route: malmo.route, ways: malmo.ways, sx: geo.sx, sz: geo.sz }
await writeFile('public/malmo/city.json.gz', gzipSync(JSON.stringify(data), { level: 9 }))
