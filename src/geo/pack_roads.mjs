// Update the OpenStreetMap snapshot used by the local course builder.
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { asWays, overpassQuery } from './roads.js'
import { turiniBounds, turiniRoads } from './presets.js'

const query = overpassQuery(turiniBounds)
const url = 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(query)
const response = process.argv[2]
  ? JSON.parse(await readFile(process.argv[2], 'utf8'))
  : await (
      await fetch(url, {
        headers: { 'User-Agent': 'RelateRally/1.0 (github.com/johnymontana/relate-rally)' },
      })
    ).json()
if (response.remark || !response.elements?.length) throw new Error(response.remark || 'No roads returned')
const ways = asWays(response)
const data = {
  copyright: '© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright',
  query,
  timestamp: response.osm3s?.timestamp_osm_base,
  presets: turiniRoads,
  ways,
}
const packed = gzipSync(JSON.stringify(data), { level: 9 })
await writeFile(new URL('../../public/geo/roads.json.gz', import.meta.url), packed)
console.log(ways.length, 'ways from', data.timestamp, 'in', packed.length, 'bytes')
