// Keep long graph imports, elevation sampling and path searches off the
// rendering thread. Terminating a worker also cancels a running WASM query.
export async function routeArea(request, onProgress, signal) {
  let pinWasm
  if (request.preferences?.recipe) {
    if (typeof window !== 'undefined') {
      const [engine, spatial] = await Promise.all([
        import('@relate/relate-wasm/relate_bg.wasm?url'),
        import('@johnymontana/spatially-relate/spatial.wasm?url'),
      ])
      pinWasm = {
        relateWasm: new URL(engine.default, document.baseURI).href,
        spatialWasm: new URL(spatial.default, document.baseURI).href,
      }
    } else pinWasm = request.pinWasm
    signal?.throwIfAborted()
  }
  if (typeof Worker === 'undefined') {
    const { prepareNetwork } = await import('../geo/network.js')
    const { planCourse } = await import('./planner.js')
    if (typeof window !== 'undefined') {
      const { preloadGraph } = await import('./index.js')
      await preloadGraph()
    }
    signal?.throwIfAborted()
    const { applyRecipe } = await import('../geo/pins.js')
    const network = await applyRecipe(
      prepareNetwork(request.ways, request.ring, request.terrain),
      request.terrain,
      request.preferences?.recipe,
      pinWasm,
    )
    signal?.throwIfAborted()
    return planCourse(network, request.terrain, request.preferences, onProgress)
  }
  const [{ default: PlannerWorker }, { default: wasmUrl }] = await Promise.all([
    import('./planner.worker.js?worker&inline'),
    import('@relate/relate-wasm/relate_bg.wasm?url'),
  ])
  signal?.throwIfAborted()
  const worker = new PlannerWorker()
  let abort
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal?.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }) => {
        if (data.progress) onProgress(data.progress)
        else if (data.error) reject(new Error(data.error))
        else resolve(data.result)
      }
      worker.onerror = (event) => {
        event.preventDefault()
        reject(new Error(event.message || 'Unable to start the course planner.'))
      }
      // An inline worker runs at a blob URL. Resolve Vite's /assets/ path
      // against the page before passing it to the worker. The portable build
      // already supplies a complete blob URL for the same engine binary.
      worker.postMessage({ ...request, pinWasm, wasmUrl: new URL(wasmUrl, document.baseURI).href })
    })
  } finally {
    signal?.removeEventListener('abort', abort)
    worker.terminate()
  }
}
