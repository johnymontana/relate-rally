import { sampleProfile } from './profile-raster.js'
self.onmessage = async ({ data }) => {
  try {
    const { geo, grid, rasterWasm } = data
    self.postMessage({ result: await sampleProfile(geo, grid, rasterWasm) })
  } catch (error) {
    self.postMessage({ error: error.message })
  }
}
