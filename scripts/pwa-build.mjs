import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { gunzipSync } from 'node:zlib'

const hash = (data) => 'sha256-' + createHash('sha256').update(data).digest('base64')

// Run after Vite has written lazy modules, worker chunks, WASM and public files.
// Only the hosted game gets a worker. Portable builds use write:false.
export async function writeWorker(dir) {
  const files = {}
  const paths = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort()
  for (const path of paths) {
    if (!/^(assets|art|cars|geo|icons|malmo|pikes|textures)\//.test(path) &&
        !['index.html', 'manifest.webmanifest', 'engine.mp3', 'licenses.txt', 'mark.svg'].includes(path)) continue
    // M70 aerial tiles use separate, explicit range requests (ADR 0039).
    if (path === 'geo/m70-ortho.bin' || path.endsWith('.map')) continue
    const bytes = await readFile(join(dir, path))
    // Some static hosts decode the gzip before delivering a JSON response.
    const integrity = hash(bytes) + (path.endsWith('.json.gz') ? ' ' + hash(gunzipSync(bytes)) : '')
    files[path === 'index.html' ? '/' : '/' + path] = [integrity, bytes.length]
  }
  if (!files['/'] || !files['/manifest.webmanifest']) throw Error('Missing offline shell')
  const code = await readFile(new URL('../src/service-worker.js', import.meta.url), 'utf8')
  await writeFile(join(dir, 'sw.js'), 'const files = ' + JSON.stringify(files) + '\n' + code)
}
