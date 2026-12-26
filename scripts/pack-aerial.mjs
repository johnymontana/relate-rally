// Offline preparation from a reviewed IGN BD ORTHO WMS response. No network.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const source = process.argv[2]
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const input = hash(readFileSync(source))
assert.equal(
  input,
  'b909cba11be9c7818ab06e2e08511bb7c8b1d51056ee51f8673a83af3877a65b',
  'Review a changed IGN release first',
)
const tiles = []
const buffers = []
let offset = 0
for (let y = 0; y < 6; y++) {
  for (let x = 0; x < 10; x++) {
    const bytes = execFileSync('gdal_translate', [
      '-q',
      '--config',
      'GDAL_PAM_ENABLED',
      'NO',
      '-of',
      'JPEG',
      '-co',
      'QUALITY=90',
      '-srcwin',
      String(x * 256),
      String(y * 256),
      '256',
      '256',
      source,
      '/vsistdout/',
    ])
    tiles.push({ offset, size: bytes.length, digest: hash(bytes) })
    buffers.push(bytes)
    offset += bytes.length
  }
}
const pack = Buffer.concat(buffers)
const index = {
  bounds: [7.38, 43.975, 7.396, 43.982],
  cols: 10,
  rows: 6,
  tile: 256,
  input,
  bytes: offset,
  sha256: hash(pack),
  tiles,
}
writeFileSync('public/geo/m70-ortho.bin', pack)
writeFileSync('src/geo/aerial-index.json', JSON.stringify(index, null, 2) + '\n')
