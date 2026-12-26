// Deterministic packing takes reviewed local files only. Acquisition is separate.
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'
import { deepStrictEqual, ok } from 'node:assert'
import { packLayers, registry } from '../src/geo/releases.js'
import aerial from '../src/geo/aerial-index.json' with { type: 'json' }
import { turiniBounds } from '../src/geo/presets.js'
const target = 'src/geo/turini-pack.json'
const digest = (b) => createHash('sha256').update(b).digest('hex')
const budget = 32 * 1024 * 1024
const read = (path) => readFileSync(path)

export function compilePack() {
  const summit = JSON.parse(read('src/geo/m70.json'))
  const roads = JSON.parse(gunzipSync(read('public/geo/roads.json.gz')))
  ok(roads.timestamp === registry.roads.release, 'Review new road snapshot and update the source ledger')
  ok(summit.version === 1 && summit.sourceDate === registry.topo.accessed, 'Review changed summit sources')
  ok(new Set(summit.buildings.map((b) => b.id)).size === summit.buildings.length, 'Duplicate building')
  ok(
    summit.ways.every((id) => roads.ways.some((w) => w.wayId === id)),
    'Unknown summit road',
  )
  const files = [
    ['network', 'public/geo/roads.json.gz', ['roads', 'presets']],
    ['terrain', 'public/geo/turini.dem', ['dem']],
    ['image', 'public/geo/turini.jpg', ['ortho']],
    ['aerial', 'public/geo/m70-ortho.bin', ['summitOrtho']],
    ['campCover', 'src/geo/camp-cover.json', ['vegetation']],
    ['infrastructure', 'public/geo/infrastructure.json', ['base']],
    ['summit', 'src/geo/m70.json', ['topo', 'canopy', 'places']],
    ['presets', 'src/geo/turini.json', ['presets']],
  ]
  const layers = files.map(([id, path, sources]) => {
    const bytes = read(path)
    const raw = bytes[0] === 31 && bytes[1] === 139 ? gunzipSync(bytes, { maxOutputLength: budget }) : bytes
    const layer = {
      id,
      schema: 1,
      sources,
      bounds: id === 'summit' ? summit.bounds : turiniBounds,
      bytes: bytes.length,
      decoded: raw.length,
      sha256: digest(bytes),
    }
    if (bytes !== raw) layer.decodedHash = digest(raw)
    if (id === 'image') {
      // Read the JPEG frame size before including it in the decoded budget.
      ok(bytes.readUInt16BE(0) === 0xffd8)
      let p = 2
      while (p + 9 < bytes.length && ![0xc0, 0xc1, 0xc2].includes(bytes[p + 1])) {
        const size = bytes.readUInt16BE(p + 2)
        ok(bytes[p] === 255 && size >= 2, 'Invalid image segment')
        p += 2 + size
      }
      ok(p + 9 < bytes.length, 'Missing image dimensions')
      layer.decoded = bytes.readUInt16BE(p + 5) * bytes.readUInt16BE(p + 7) * 4
    }
    if (id === 'summit') {
      const input = read('src/geo/width-support.json')
      const support = JSON.parse(input)
      ok(
        support.network === digest(read('public/geo/roads.json.gz')) &&
          support.accessed === summit.sourceDate &&
          support.width === summit.width &&
          /^[a-f0-9]{64}$/.test(support.survey),
        'Stale survey support',
      )
      const ends = new Map()
      for (const r of support.spans) {
        ok(
          summit.ways.includes(r.way) &&
            /^TRONROUT[0-9]+$/.test(r.id) &&
            (ends.get(r.way) ?? 0) <= r.start &&
            r.start < r.end &&
            r.end <= 1 &&
            r.residual >= 0 &&
            r.residual <= 7,
          'Invalid or overlapping survey support',
        )
        ends.set(r.way, r.end)
      }
      layer.supportHash = digest(input)
      layer.supportBytes = input.length
    }
    if (id === 'campCover') {
      const cover = JSON.parse(raw)
      deepStrictEqual(cover.bounds, [7.397, 43.986, 7.4085, 43.991])
      ok(cover.rows.length === 90 && cover.rows.every((r) => /^[01]{150}$/.test(r)))
      layer.bounds = cover.bounds
    }
    if (id === 'infrastructure') {
      const { features, release, license } = JSON.parse(raw)
      ok(release === registry.base.release && license.includes('ODbL 1.0'))
      ok(features.length === 25 && new Set(features.map((f) => f.id)).size === features.length)
      ok(new Set(features.map((f) => f.osm)).size === features.length)
      for (const f of features) {
        ok(/^([wn])[0-9]+@[0-9]+$/.test(f.osm))
        ok(['pylon', 'platter', 'aerialway_station', 'guard_rail', 'retaining_wall'].includes(f.kind))
        const coords = f.osm.startsWith('n') ? [f.coordinates] : f.coordinates
        ok(
          coords.length &&
            coords.every(
              ([x, y]) =>
                x >= turiniBounds[0] && x <= turiniBounds[2] && y >= turiniBounds[1] && y <= turiniBounds[3],
            ),
        )
      }
    }
    if (id === 'aerial') {
      deepStrictEqual([aerial.cols, aerial.rows, aerial.tile], [10, 6, 256])
      deepStrictEqual(aerial.bounds, [7.38, 43.975, 7.396, 43.982])
      layer.bounds = aerial.bounds
      layer.indexHash = digest(JSON.stringify(aerial))
      layer.decoded = aerial.cols * aerial.rows * aerial.tile ** 2 * 4
      ok(aerial.bytes === bytes.length && aerial.sha256 === layer.sha256, 'Changed aerial pack')
      ok(aerial.tiles.length === aerial.cols * aerial.rows, 'Missing tiles')
      let end = 0
      for (const tile of aerial.tiles) {
        ok(tile.offset === end && tile.size > 0, 'Invalid tile span')
        end += tile.size
        ok(digest(bytes.subarray(tile.offset, end)) === tile.digest, 'Damaged aerial tile')
      }
      ok(end === bytes.length)
    }
    if (id === 'terrain') {
      const [width, height, step] = [0, 2, 4].map((i) => raw.readUInt16LE(i))
      ok(width === 7200 && height === 7800 && step === 40, 'Unexpected terrain dimensions')
      const tiles = raw.subarray(6, 6 + (width * height) / (step * step))
      ok(tiles.every((x) => x === 0 || x === 1))
      const fineCount = tiles.reduce((a, b) => a + b, 0)
      ok(
        raw.length === 6 + tiles.length + 2 * ((width * height) / 100 + fineCount * step * step),
        'Truncated terrain',
      )
      layer.grid = { width, height, step, fineCount }
      layer.decoded += (width * height) / 50 + tiles.length * 3
    }
    ok(layer.decoded <= budget, 'Layer exceeds decoded budget')
    return layer
  })
  const { excluded, notices } = packLayers(layers)
  ok(!excluded.length, 'Unreviewed pack layer ' + excluded.join(', '))
  const names = files.filter(([, p]) => p.startsWith('public/geo/')).map(([, p]) => p.split('/').pop())
  deepStrictEqual(
    readdirSync('public/geo').sort(),
    [...names, 'credits.html'].sort(),
    'Unexpected pack files',
  )
  const credits = read('public/geo/credits.html').toString()
  for (const label of [
    'OpenStreetMap',
    'roads.json.gz',
    'infrastructure.json',
    'Licence Ouverte 2.0',
    'Overture',
    'Community Data License Agreement',
  ])
    ok(credits.includes(label), 'Missing notice ' + label)
  const body = {
    schema: 1,
    region: 'Turini',
    bounds: turiniBounds,
    crs: 'OGC:CRS84',
    heightUnit: 'm',
    verticalDatum: null,
    layers,
    notices,
    creditsHash: digest(credits),
  }
  return { ...body, version: 'turini-' + digest(JSON.stringify(body)).slice(0, 16) }
}

export function verifyPack() {
  deepStrictEqual(
    compilePack(),
    JSON.parse(read(target)),
    'Unreviewed Turini pack change. Check inputs and regenerate the manifest.',
  )
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.includes('--write')) writeFileSync(target, JSON.stringify(compilePack(), null, 2) + '\n')
  else verifyPack()
  console.log(JSON.parse(read(target)).version)
}
