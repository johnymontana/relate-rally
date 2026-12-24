import init from '@relate/relate-wasm'
import wasmUrl from '@relate/relate-wasm/relate_bg.wasm?url'
import { openStage } from './stage.js'
import { record } from './storage.js'

export { clearTelemetry } from './telemetry.js'
export { saveCourse, loadCourse, listCourses, deleteCourse, getBest } from './storage.js'

let engine
export function preloadGraph() {
  return engine ??= init({ module_or_path: wasmUrl }).catch(error => {
    engine = null
    throw error
  })
}

export async function buildGraph(course) {
  const [, previous] = await Promise.all([preloadGraph(), record(course.id)])
  return openStage(course, previous)
}
