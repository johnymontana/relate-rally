// Local import of IGN BD TOPO zone_de_vegetation, see docs/infrastructure.md.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { inside } from '../src/geo/roads.js'
import assert from 'node:assert/strict'
const raw = readFileSync(process.argv[2])
const source = JSON.parse(raw)
const bounds = [7.397, 43.986, 7.4085, 43.991]
const [west, south, east, north] = bounds
assert.equal(source.features.length, 6)
const rings = source.features
  .filter((f) => f.properties.nature === 'Forêt fermée de conifères')
  .flatMap((f) => f.geometry.coordinates)
assert.ok(rings.length)
const rows = []
for (let j = 0; j < 90; j++) {
  let row = ''
  for (let i = 0; i < 150; i++) {
    const p = [west + ((i + 0.5) * (east - west)) / 150, north - ((j + 0.5) * (north - south)) / 90]
    row += rings.some(([outer, ...holes]) => inside(p, outer) && !holes.some((r) => inside(p, r))) ? '1' : '0'
  }
  rows.push(row)
}
const sha256 = createHash('sha256').update(raw).digest('hex')
writeFileSync('src/geo/camp-cover.json', JSON.stringify({ bounds, sha256, rows }, null, 2) + '\n')
