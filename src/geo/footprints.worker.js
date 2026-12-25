import { joinFootprints, sectionLines } from './footprints.js'

self.onmessage = async ({ data }) => {
  try {
    const { geo, sections, buildings, wasm } = data
    const rows = await joinFootprints(sectionLines(geo, sections), buildings, wasm)
    self.postMessage({ rows })
  } catch (error) {
    self.postMessage({ error: error.message || 'Building join failed.' })
  }
}
