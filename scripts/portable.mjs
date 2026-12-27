// Build a single downloadable game, leaving the normal Vite output untouched.
import { build } from 'vite'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const target = resolve(process.argv[2] || 'dist/Relate-Rally.html')
const { output } = await build({
  logLevel: 'warn',
  build: {
    write: false,
    copyPublicDir: false,
    modulePreload: false,
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  plugins: [
    {
      name: 'portable-three-assets',
      // Three.js computes texture and vehicle names at runtime. Resolve their
      // complete URLs in the packed file without patching fetch or the DOM.
      transform(code, id) {
        if (!id.endsWith('/src/graphics.js')) return
        return code.replace(/\.loadAsync\(([^()]+)\)/g, '.loadAsync(globalThis.rallyFiles[$1])')
      },
    },
  ],
})

const types = {
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.txt': 'text/plain;charset=utf-8',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.html': 'text/html;charset=utf-8',
}
const files = {}
function pack(path, bytes) {
  const zipped = gzipSync(bytes)
  const compress = zipped.length < bytes.length * 0.9
  const data = compress ? zipped : Buffer.from(bytes)
  files['/' + path] = [types[extname(path)] || 'application/octet-stream', compress, data.toString('base64')]
}

for (const path of await readdir('public', { recursive: true, withFileTypes: true })) {
  if (!path.isFile()) continue
  const file = path.parentPath + '/' + path.name
  if (file === 'public/manifest.webmanifest' || file.replaceAll('\\', '/').startsWith('public/icons/')) continue
  let bytes = await readFile(file)
  if (path.name === 'credits.html' && path.parentPath.endsWith('malmo')) {
    const malmo = await readFile('public/malmo/city.json.gz', 'base64')
    bytes = Buffer.from(bytes.toString().replace(
      'href="city.json.gz" download',
      'href="data:application/gzip;base64,' + malmo + '" download="malmo.json.gz"',
    ))
  } else if (path.name === 'credits.html' && path.parentPath.endsWith('pikes')) {
    const roads = await readFile('public/pikes/road.json.gz', 'base64')
    bytes = Buffer.from(bytes.toString().replace(
      'href="road.json.gz" download',
      'href="data:application/gzip;base64,' + roads + '" download="pikes.json.gz"',
    ))
  } else if (path.name === 'credits.html') {
    const infrastructure = await readFile('public/geo/infrastructure.json', 'base64')
    const roads = await readFile('public/geo/roads.json.gz', 'base64')
    bytes = Buffer.from(
      bytes
        .toString()
        .replace(
          'href="infrastructure.json" download',
          'href="data:application/json;base64,' + infrastructure + '" download="infrastructure.json"',
        )
        .replace(
          'href="roads.json.gz" download',
          'href="data:application/gzip;base64,' + roads + '" download="roads.json.gz"',
        ),
    )
  }
  pack(file.slice(7).replaceAll('\\', '/'), bytes)
}

let css = '',
  js = ''
for (const item of output) {
  if (item.type === 'chunk') js += item.code
  else if (item.fileName.endsWith('.css')) css += item.source
  else if (item.fileName !== 'index.html') pack(item.fileName, item.source)
}

// Run this bootstrap as an inline module. The app stays an ES module too,
// so double-clicking the HTML doesn't need a server or local-file imports.
async function launch(assets, css, js) {
  const urls = (globalThis.rallyFiles = Object.create(null))
  for (const [name, [type, compressed, data]] of Object.entries(assets)) {
    const raw = atob(data)
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    const file = new Blob([bytes], { type })
    const payload = compressed
      ? new Blob(
          [await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()],
          { type },
        )
      : file
    urls[name] = URL.createObjectURL(payload)
    css = css.replaceAll(name, urls[name])
    js = js.replaceAll(name, urls[name])
  }
  const icon = document.createElement('link')
  icon.rel = 'icon'
  icon.href = urls['/mark.svg']
  const style = document.createElement('style')
  style.textContent = css
  document.head.append(icon, style)
  const script = document.createElement('script')
  script.type = 'module'
  script.textContent = js
  document.body.append(script)
}

const literal = (data) => JSON.stringify(data).replaceAll('<', '\\u003c')
const source = await readFile('index.html', 'utf8')
const html = source
  .replace(/\s*<link [^>]*>/g, '')
  .replace(
    /<script type="module"[^>]*><\/script>/,
    () =>
      '<script type="module">await (' +
      launch.toString() +
      ')(' +
      literal(files) +
      ',' +
      literal(css) +
      ',' +
      literal(js) +
      ')</script>',
  )
await mkdir(dirname(target), { recursive: true })
await writeFile(target, html)
console.log(target, (Buffer.byteLength(html) / 1e6).toFixed(1) + ' MB')
