import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import init, { RelateDb } from '@relate/relate-wasm'
import { courseFacts, reverseFacts } from './facts.js'
import { openStage } from './stage.js'
import { schedule, hintAt, hintReader } from './context.js'

await init({
  module_or_path: await readFile(new URL(import.meta.resolve('@relate/relate-wasm/relate_bg.wasm'))),
})
const points = [
  { x: 0, y: 0, z: 0 },
  { x: 0, y: 0, z: -100 },
  { x: 100, y: 0, z: -100 },
  { x: 100, y: 0, z: -200 },
]
const course = { id: 'bend', name: 'Bridge controls', points, length: 300, surface: 'asphalt' }
const base = courseFacts(course, { points, alt: 0 })
base.sources.push({ id: 'field', name: 'Fixture' })
for (const id of ['span', 'sight'])
  base.observations.push({ id, source: 'field', method: 'Fixture', confidence: 'confirmed' })
base.crossings = [{ bridge: 'deck', water: 'creek', start: 80 / 300, end: 90 / 300, evidence: 'span' }]
base.views = [
  { bridge: 'deck', direction: 1, start: 20 / 300, end: 66 / 300, evidence: 'sight' },
  { bridge: 'deck', direction: -1, start: 121 / 300, end: 173 / 300, evidence: 'sight' },
]
function stage(t, facts, context) {
  const g = openStage({ ...course, facts, points: facts?.reversed ? points.toReversed() : points, context })
  t.after(g.close)
  return g
}

test('a sighted crossing annotates the original call, reverses relation and survives offline without querying during playback', (t) => {
  const plain = stage(t)
  const f = stage(t, base)
  assert.deepEqual(f.calls, plain.calls)
  assert.deepEqual(f.profile(), plain.profile())
  assert.deepEqual(f.splits, plain.splits)
  assert.deepEqual(plain.context, [])
  assert.equal(f.context.length, 1)
  assert.equal(f.context[0].label, 'After bridge')
  assert.equal(f.context[0].seq, 1)
  assert.equal(f.calls[0].direction, 'right')
  assert.equal(f.context[0].apex, 100)
  assert.deepEqual(f.context[0].sources, ['span', 'sight'])
  const frozen = JSON.parse(JSON.stringify(f.context))
  const r = stage(t, reverseFacts(base), frozen)
  assert.equal(r.context.length, 1)
  assert.equal(r.context[0].label, 'Before bridge')
  assert.equal(r.calls.find((c) => c.seq === r.context[0].seq).direction, 'left')
  const reloaded = stage(t, base, frozen)
  assert.deepEqual(reloaded.context, frozen)
  reloaded.close()
  const execute = t.mock.method(RelateDb.prototype, 'execute')
  assert.equal(hintAt(reloaded.context, 40)?.label, 'After bridge')
  assert.equal(hintAt(reloaded.context, 80), undefined)
  assert.equal(execute.mock.callCount(), 0)
})

test('a hidden approach, uncertain structure or ambiguous crossing cannot inherit a saved hint', (t) => {
  const old = stage(t, base).context
  for (const mutate of [
    (f) => (f.views[0].state = 'blocked'),
    (f) => (f.views[0].evidence = 'model'),
    (f) => (f.crossings[0].conflict = true),
    (f) => (f.views[0].ambiguous = true),
    (f) => (f.observations.at(-2).confidence = 'unknown'),
    (f) => f.crossings.push({ ...f.crossings[0], start: 95 / 300, end: 105 / 300 }),
  ]) {
    const f = structuredClone(base)
    mutate(f)
    assert.deepEqual(stage(t, f, old).context, [])
  }
})

const bends = [
  { seq: 4, direction: 'right', from: 0, meters: 100, grade: 3 },
  { seq: 5, direction: 'left', from: 100, meters: 142, grade: 1 },
]
const inputs = {
  length: 300,
  observations: [
    { id: 'width', confidence: 'mapped' },
    { id: 'paving', confidence: 'mapped' },
  ],
  stations: [],
}
const g = {
  bridgeViews: [],
  cues: [],
  landmarks: [],
  sections: [
    { start: 0, end: 78, width: 7 },
    { start: 78, end: 90, width: 5 },
    { start: 90, end: 120, width: 5 },
  ],
  surfaces: [
    { start: 0, end: 65, surface: 'asphalt', evidence: 'paving' },
    { start: 65, end: 120, surface: 'gravel', evidence: 'paving' },
    { start: 120, end: 300, surface: 'dirt', evidence: 'paving' },
  ],
}

test('narrowing wins a crowded approach with a 40 m quiet interval, sustained supported surfaces survive and gaps do not', () => {
  const hints = schedule(bends, g, inputs)
  assert.equal(hints.length, 1)
  assert.equal(hints[0].label, 'Narrows')
  assert.ok(hints[0].end - hints[0].start >= 20)
  assert.ok(hints[0].end <= hints[0].at - 3)
  const short = { ...g, sections: g.sections.slice(0, 2) }
  assert.equal(schedule(bends, short, inputs)[0].label, 'Into gravel')
  assert.deepEqual(schedule(bends, short, { ...inputs, observations: [] }), [])
  assert.deepEqual(schedule(bends, g, { ...inputs, fictional: true }), [])
})

test('a single visible landmark must have a unique unambiguous station on the approach', () => {
  const context = {
    ...g,
    sections: [],
    surfaces: [],
    cues: [{ building: 'lodge', start: 15, end: 65, evidence: 'survey' }],
    landmarks: [{ building: 'lodge', category: 'hotel', place: 'hotel' }],
  }
  const station = { at: 80 / 300, place: 'hotel', building: 'lodge' }
  const read = (stations) => schedule(bends, context, { ...inputs, stations })
  assert.equal(read([station])[0].label, 'After hotel')
  assert.deepEqual(read([{ ...station, at: 0.9 }]), [])
  assert.deepEqual(read([{ ...station, ambiguous: true }]), [])
  assert.deepEqual(read([station, station]), [])
  context.cues = []
  assert.deepEqual(read([station]), [])
})

test('a missed window, reset, or backtrack cannot replay a stale cue and a restart clears suppression', () => {
  const reader = hintReader([
    { start: 10, end: 52, label: 'Narrows' },
    { start: 101, end: 130, label: 'Into gravel' },
  ])
  assert.equal(reader(10), 'Narrows')
  reader.reset(20)
  assert.equal(reader(21), '')
  assert.equal(reader(106), '')
  reader.reset()
  assert.equal(reader(110), 'Into gravel')
  assert.equal(reader(106, true), '')
  assert.equal(reader(108), '')
  reader.reset()
  assert.equal(reader(10), 'Narrows')
})

test('sustained grade and crest hints use the playable profile and skip missing or simulated heights', () => {
  const call = { direction: 'left', seq: 50, meters: 100, from: 0, grade: 4 }
  const path = (y) => Array.from({ length: 101 }, (_, i) => ({ meters: i * 2, y: y(i * 2) }))
  const profile = (sample, confidence = 'estimated') =>
    schedule(
      [call],
      { ...g, sections: [], surfaces: [] },
      { ...inputs, observations: [{ id: 'grade', confidence }] },
      path(sample),
    )
  assert.equal(profile((m) => m * 0.12)[0].label, 'Steep climb')
  assert.equal(profile((m) => -m * 0.11)[0].label, 'Steep descent')
  assert.equal(profile((m) => -Math.abs(m - 100) * 0.06)[0].label, 'Crest')
  assert.deepEqual(
    profile((m) => m * 0.06),
    [],
  )
  assert.deepEqual(
    profile((m) => m * 0.12, 'fictional'),
    [],
  )
  assert.deepEqual(
    profile((m) => m * 0.12, 'unknown'),
    [],
  )
})
