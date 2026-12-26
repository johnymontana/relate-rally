import { openSpatial } from '@johnymontana/spatially-relate'
import { projectInfrastructure } from './infrastructure.js'
import { evaluateViews } from './visibility.js'
import { joinFootprints, sectionLines } from './footprints.js'

self.onmessage = async ({ data }) => {
  try {
    const { geo, sections, buildings, wasm } = data
    if (data.features) {
      const store = await openSpatial({ ...wasm, ontology: false })
      try {
        self.postMessage({ items: projectInfrastructure(store, geo, data.features) })
      } finally {
        await store.close()
      }
      return
    }
    const result = await joinFootprints(sectionLines(geo, sections), buildings, wasm, geo, data.layers)
    if (data.grid) {
      try {
        const pack = { ...data.pack, buildings: result.prepared }
        const nearest = new Set(result.rows.map((r) => r.building))
        if (!nearest.has(data.grid.target)) delete data.grid.target
        Object.assign(result, await evaluateViews(geo, result.prepared, data.grid, data.rasterWasm, pack))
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
