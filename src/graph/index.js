import init from '@relate/relate-wasm'
import { engineModule } from './modules.js'
import { openStage } from './stage.js'
import { comparisonKey } from './revision.js'
import { record } from './storage.js'

export { clearTelemetry } from './telemetry.js'
export { saveCourse, loadCourse, listCourses, deleteCourse, getBest, record, storageEstimate } from './storage.js'

let engine
export function preloadGraph() {
  return (engine ??= engineModule()
    .then((module) => init({ module_or_path: module }))
    .catch((error) => {
      engine = null
      throw error
    }))
}

export async function buildGraph(course, settings) {
  const [, previous] = await Promise.all([
    preloadGraph(),
    record(comparisonKey(course.id, course.manifest, settings)),
  ])
  return openStage(course, previous, settings)
}
