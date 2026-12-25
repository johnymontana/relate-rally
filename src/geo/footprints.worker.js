import { modelViews } from './visibility.js'
import { joinFootprints, sectionLines } from './footprints.js'

self.onmessage = async ({ data }) => {
  try {
    const { geo, sections, buildings, wasm } = data
    const result = await joinFootprints(sectionLines(geo, sections), buildings, wasm, geo, data.layers)
    if (data.grid) {
      try {
        result.views = await modelViews(geo, result.prepared, data.grid, data.rasterWasm)
      } catch {
        // Missing optional raster assets leave visibility unknown.
        result.views = []
      }
    }
    self.postMessage(result)
  } catch (error) {
    self.postMessage({ error: error.message || 'Building join failed.' })
  }
}
