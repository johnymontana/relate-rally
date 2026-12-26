import { engineModule, spatialModules } from './modules.js'

// Keep long graph imports, elevation sampling and path searches off the
// rendering thread. Terminating a worker also cancels a running WASM query.
export async function routeArea(request, onProgress, signal) {
  let pinWasm
  if (request.preferences?.recipe) {
    pinWasm = typeof window !== 'undefined' ? await spatialModules(signal) : request.pinWasm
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
  const [{ default: PlannerWorker }, engine] = await Promise.all([
    import('./planner.worker.js?worker&inline'),
    pinWasm?.relateWasm ?? engineModule(signal),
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
      worker.postMessage({ ...request, pinWasm, engine })
    })
  } finally {
    signal?.removeEventListener('abort', abort)
    worker.terminate()
  }
}
