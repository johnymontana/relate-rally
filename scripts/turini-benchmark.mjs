// Offline reference capture. Normal runs never update the approved values.
import assert from 'node:assert/strict'
import { scorePanels, survey, widthScore } from './m70-study.mjs'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import init from '@relate/relate-wasm'
import { drape, turiniBounds } from '../src/geo/index.js'
import { turiniPresets as presets } from '../src/geo/presets.js'
import { decodeNetwork, prepareNetwork } from '../src/geo/network.js'
import { decodeTurini } from '../src/geo/terrain.js'
import { calibrate } from '../src/geo/references.js'
import { compilePilot } from '../src/geo/m70.js'
import { sectionLines } from '../src/geo/footprints.js'
import { courseGeo, Road } from '../src/drive.js'
import { openStage } from '../src/graph/stage.js'
import { planCourse } from '../src/graph/planner.js'
import summit from '../src/geo/m70.json' with { type: 'json' }

const manifest = new URL('../tests/fixtures/turini.json', import.meta.url)
const positions = {
  turini: [725, 1810, 2928],
  argent: [129, 2264, 2434],
  mairis: [914, 1225, 1864],
  moulinet: [1009, 2228, 5083],
  m70: [325, 925, 975],
}
const file = (path) => readFileSync(new URL('../' + path, import.meta.url))
const digest = (data) => createHash('sha256').update(data).digest('hex')
const mm = (x) => Math.round(x * 1000) || 0
function pose(road, calls, m) {
  const xyz = ({ x, y, z }, h) => [mm(x), mm(y + h), mm(z)]
  const note = calls.find((n) => n.meters > m)
  return {
    m,
    eye: xyz(road.at(m), 1.45),
    look: xyz(road.at(m + 12), 1.18),
    next: [note.direction, note.grade, mm(note.meters)],
  }
}

function fingerprint(points) {
  return digest(JSON.stringify(points.map(({ x, y, z }) => [mm(x), mm(y), mm(z)])))
}

export async function capture({ lines, calibratedLines } = {}) {
  const start = performance.now()
  await init({
    module_or_path: readFileSync(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
  })
  const sources = [
    'public/geo/roads.json.gz',
    'public/geo/turini.dem',
    'public/geo/turini.jpg',
    'src/geo/turini.json',
    'src/geo/m70.json',
  ]
  const blob = (path) => new Blob([file(path)])
  const terrain = await decodeTurini(blob(sources[1]))
  const ways = await decodeNetwork(blob(sources[0]))
  const ring = [
    [7.384, 43.97725],
    [7.384, 43.981],
    [7.392, 43.981],
    [7.392, 43.97725],
  ]
  const preferences = { surface: 'asphalt', elevation: 'uphill' }
  const planned = planCourse(prepareNetwork(ways, ring, terrain), terrain, preferences)
  const control = { ...planned, id: 'm70' }
  const courses = [...presets.map((p) => ({ ...p, route: drape(p.route, terrain) })), control]
  const stages = {}
  for (const course of courses) {
    const { id, name, surface } = course
    const geo = courseGeo(course)
    const graph = openStage({ ...course, points: geo.points })
    try {
      const road = new Road(graph, surface)
      const views = positions[id].map((m) => pose(road, graph.calls, m))
      const stage = {
        name,
        origin: [geo.lon, geo.lat, geo.alt],
        direction: 'forward',
        lengthMm: mm(road.length),
        line: fingerprint(graph.points),
        surfaces: graph.surfaceSpans.map((s) => [s.surface, mm(s.end * road.length)]),
        views,
      }
      if (id === 'm70') {
        const pilot = compilePilot(course, geo, summit)
        if (lines) writeFileSync(lines, JSON.stringify(sectionLines(geo, pilot.sections)), { flag: 'wx' })
        if (calibratedLines) {
          const draft = { ...course }
          calibrate(draft, geo)
          const next = compilePilot(draft, geo, summit)
          writeFileSync(calibratedLines, JSON.stringify(sectionLines(geo, next.sections)), { flag: 'wx' })
        }
        const enhanced = openStage({ ...course, points: geo.points, pilot })
        try {
          assert.deepEqual(enhanced.points, graph.points)
          assert.deepEqual(enhanced.splits, graph.splits)
          assert.equal(enhanced.geographic.landmarks(0, 400).length, 0)
          stage.inferredMm = mm(planned.length * planned.match.inferred)
          stage.ways = planned.ways.map((w) => [w.id, mm(w.end)])
          stage.anchors = [course.route[0], course.route.at(-1)]
        } finally {
          enhanced.close()
        }
      }
      stages[id] = stage
    } finally {
      graph.close()
    }
  }
  return {
    snapshot: {
      schema: 1,
      planner: 'ADR 0005, Relate 1.7.0',
      seed: 93712,
      bounds: turiniBounds,
      ring,
      preferences,
      osm: ways[0].timestamp,
      inputs: Object.fromEntries(sources.map((path) => [path, digest(file(path))])),
      stages,
    },
    loadMs: Math.round(performance.now() - start),
  }
}

export function compare(actual, expected = JSON.parse(readFileSync(manifest))) {
  const drift = {}
  for (const [id, prev] of Object.entries(expected.stages)) {
    const current = actual.stages[id]
    assert.ok(current, 'Missing stage ' + id)
    drift[id] = Math.max(
      ...prev.views.map((v, i) => Math.hypot(...v.eye.map((x, k) => current.views[i].eye[k] - x))),
    )
    assert.equal(drift[id], 0, id + ' camera drift in mm')
    assert.equal(current.line, prev.line, id + ' changed driving line')
    assert.deepEqual(current.surfaces, prev.surfaces, id + ' changed surface boundaries')
  }
  assert.deepEqual(actual, expected)
  return drift
}

// Missing controls and uncollected responses never satisfy release gates.
export function evaluate(widths, responses, stageIds, studyKey) {
  const width = widthScore(widths)
  if (studyKey) {
    assert.ok(stageIds.includes('m70'), 'Missing M70 stage')
    return { width, stages: { m70: scorePanels(studyKey, responses) } }
  }
  // Legacy rows still describe aggregate preferences. They cannot prove
  // that each M70 driver saw all six views in both directions.
  assert.ok(responses.every((r) => !('views' in r)), 'Pass --study-key for paired responses')
  const stages = {}
  for (const stage of stageIds) {
    const drivers = new Map()
    for (const r of responses.filter((r) => r.stage === stage && r.familiar === true)) {
      assert.ok(
        typeof r.driver === 'string' &&
          r.driver.trim() &&
          ['pilot', 'control', 'unsure'].includes(r.preference),
      )
      assert.ok(typeof r.pilotRecognized === 'boolean' && typeof r.controlRecognized === 'boolean')
      const d = drivers.get(r.driver) ?? { n: 0, preferred: 0, pilot: 0, control: 0 }
      d.n++
      d.preferred += Number(r.preference === 'pilot')
      d.pilot += Number(r.pilotRecognized)
      d.control += Number(r.controlRecognized)
      drivers.set(r.driver, d)
    }
    const average = (key) =>
      drivers.size ? [...drivers.values()].reduce((n, d) => n + d[key] / d.n, 0) / drivers.size : null
    const preference = average('preferred'),
      pilot = average('pilot'),
      control = average('control')
    stages[stage] = {
      drivers: drivers.size,
      preference,
      pilot,
      control,
      passed: stage !== 'm70' && drivers.size >= 10 && preference >= 0.7 && pilot > control,
    }
  }
  return { width, stages }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const flag = (key) => {
    const i = process.argv.indexOf(key)
    if (i === -1) return null
    const path = process.argv[i + 1]
    assert.ok(path && !path.startsWith('--'), 'Missing path for ' + key)
    return path
  }
  const privateJSON = (option, fallback) => {
    const path = flag(option)
    if (!path) return fallback
    try {
      return JSON.parse(readFileSync(path, 'utf8'))
    } catch {
      // Parsing errors may quote a participant's answer.
      throw Error('Cannot read valid JSON for ' + option)
    }
  }
  const { snapshot, loadMs } = await capture({
    lines: flag('--lines'),
    calibratedLines: flag('--calibrated-lines'),
  })
  if (flag('--candidate'))
    writeFileSync(flag('--candidate'), JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx' })
  else {
    const widths = survey(flag('--survey') ? readFileSync(flag('--survey'), 'utf8') : undefined)
    const key = privateJSON('--study-key', null)
    const responses = privateJSON('--responses', [])
    console.log(
      JSON.stringify(
        {
          loadMs,
          driftMm: compare(snapshot),
          inferredM: snapshot.stages.m70.inferredMm / 1000,
          ...evaluate(widths, responses, Object.keys(snapshot.stages), key),
        },
        null,
        2,
      ),
    )
  }
}
