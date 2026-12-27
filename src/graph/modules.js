// Cache compiled code only. Each worker instantiates fresh memory and owns
// its database. At most four entries live for the lifetime of this page.
export function moduleLoader(compile) {
  let current
  return async function load(signal) {
    signal?.throwIfAborted()
    if (!current) {
      const controller = new AbortController()
      const entry = { controller, users: 0 }
      entry.promise = compile(controller.signal).then(
        (value) => {
          entry.ready = true
          return value
        },
        (error) => {
          if (current === entry) current = null
          throw error
        },
      )
      current = entry
    }
    const entry = current
    if (entry.ready) return entry.promise
    entry.users++
    let abort
    try {
      if (!signal) return await entry.promise
      return await new Promise((resolve, reject) => {
        abort = () => reject(signal.reason)
        signal.addEventListener('abort', abort, { once: true })
        entry.promise.then(resolve, reject)
      })
    } finally {
      signal?.removeEventListener('abort', abort)
      if (--entry.users === 0 && !entry.ready && current === entry) {
        current = null
        entry.controller.abort()
      }
    }
  }
}

function asset(resolve) {
  return moduleLoader(async (signal) => {
    const path = new URL((await resolve()).default, document.baseURI).href
    signal.throwIfAborted()
    const response = await fetch(path, { signal })
    if (!response.ok) throw Error('Could not load course engine (' + response.status + ')')
    const module =
      WebAssembly.compileStreaming && response.headers.get('content-type') === 'application/wasm'
        ? await WebAssembly.compileStreaming(response)
        : await WebAssembly.compile(await response.arrayBuffer())
    // Older browsers can still use the original absolute URL in blob workers.
    try {
      structuredClone(module)
      return module
    } catch {
      return path
    }
  })
}

export const engineModule = asset(() => import('@relate/relate-wasm/relate_bg.wasm?url'))
export const spatialModule = asset(() => import('@johnymontana/spatially-relate/spatial.wasm?url'))
export const localModule = asset(() => import('@johnymontana/spatially-relate/local.wasm?url'))
export const rasterModule = asset(() => import('@johnymontana/spatially-relate/raster.wasm?url'))

export async function spatialModules(signal) {
  const [relateWasm, spatialWasm] = await Promise.all([engineModule(signal), spatialModule(signal)])
  return { relateWasm, spatialWasm }
}
