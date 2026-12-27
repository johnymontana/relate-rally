// scripts/pwa-build.mjs supplies files from this exact build. Keep one copy
// of each unchanged asset across updates. A partial install can resume without
// replacing a single response used by the active worker.
const cacheName = 'relate-rally-pwa-v1'
const entries = Object.entries(files)
const keys = new Map(entries.map(([path, [integrity]]) => [
  path, new URL(path + '?revision=' + encodeURIComponent(integrity.split(' ')[0]), self.location.origin).href,
]))
const total = entries.reduce((sum, [, [, bytes]]) => sum + bytes, 0)
let saving

async function download() {
  const cache = await caches.open(cacheName)
  const stored = new Set((await cache.keys()).map((request) => request.url))
  let saved = 0, next = 0, last = 0, failure
  async function save() {
    while (!failure && next < entries.length) {
      const [path, [integrity, bytes]] = entries[next++]
      const key = keys.get(path)
      try {
        if (!stored.has(key)) {
          const response = await fetch(path, { integrity, cache: 'no-cache', redirect: 'error' })
          if (response.status !== 200) throw Error('Unavailable game file: ' + path)
          await cache.put(key, response)
        }
        saved += bytes
        if (stored.size < entries.length && saved - last >= total * 0.04) {
          last = saved
          const clients = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })
          for (const client of clients) client.postMessage({ type: 'rally-progress', saved, total })
        }
      } catch (error) {
        failure = error
      }
    }
  }
  // Limit simultaneous transfers on phones, especially large WASM and terrain files.
  await Promise.all([save(), save(), save()])
  if (failure) throw failure
}

function prepare() {
  return saving ??= download().finally(() => { saving = null })
}

self.addEventListener('install', (event) => event.waitUntil(prepare()))

// Use the browser's waiting phase. A live race may still request older chunks.
self.addEventListener('activate', (event) => event.waitUntil((async () => {
  const cache = await caches.open(cacheName)
  const current = new Set(keys.values())
  for (const request of await cache.keys()) {
    if (!current.has(request.url)) await cache.delete(request)
  }
  await self.clients.claim()
})()))

// Check for eviction and repair missing entries on relaunch or explicit retry.
self.addEventListener('message', (event) => {
  if (event.data !== 'rally-check') return
  event.waitUntil(prepare().then(
    () => event.source.postMessage({ type: 'rally-ready' }),
    () => event.source.postMessage({ type: 'rally-error' }),
  ))
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET' || request.headers.has('Range')) return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  const home = request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')
  if (!home && url.search) return
  const key = keys.get(home ? '/' : url.pathname)
  if (!key) return
  event.respondWith(caches.match(key, { cacheName, ignoreVary: true })
    .catch(() => null)
    .then((hit) => hit || fetch(request)))
})
