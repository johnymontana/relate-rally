import { applyRecipe } from '../geo/pins.js'
import init from '@relate/relate-wasm'
import { prepareNetwork } from '../geo/network.js'
import { planCourse } from './planner.js'

self.onmessage = async ({ data }) => {
  try {
    const { ways, ring, terrain, preferences, wasmUrl } = data
    await init({ module_or_path: wasmUrl })
    const network = await applyRecipe(
      prepareNetwork(ways, ring, terrain),
      terrain,
      preferences?.recipe,
      data.pinWasm,
    )
    const result = planCourse(network, terrain, preferences, (progress) => self.postMessage({ progress }))
    self.postMessage({ result })
  } catch (error) {
    self.postMessage({ error: error.message || 'Course generation failed.' })
  }
}
