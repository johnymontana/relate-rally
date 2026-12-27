import test from 'node:test'
import assert from 'node:assert/strict'
import { patterns, recommend, bends, practise } from './practice.js'
import { preferences } from '../controls.js'

const settings = preferences({ telemetry: true, handlingV2: false, precision: false })
const setup = { ...settings, device: 'keyboard' }
const course = {
  id: 'saved',
  manifest: { physics: 'g1' },
  surface: 'gravel',
  selection: { loss: 0.15 },
  frozen: {
    lat: 45,
    lon: 7,
    sx: 79000,
    sz: 111132,
    points: [
      { x: 0, y: 10, z: 0 },
      { x: 0, y: 5, z: -50 },
      { x: 50, y: 0, z: -50 },
    ],
  },
}
const base = { ...course, surface: 'asphalt', selection: { loss: 0 } }
const { line, ...apex } = bends(course)[0]
const incident = { ...apex, key: 2, near: true, locks: 4, off: 0, impacts: 0 }
const run = { corners: [incident], seconds: 90, controls: setup }
const history = (runs, key = 'saved@g1') => patterns(course, key, runs, settings)

test('coaching off, practice off and cancellation cannot publish a match', async () => {
  let reads = 0,
    enabled = false
  const read = () => {
    reads++
    return history([run, run])
  }
  assert.equal(await practise([course], settings, () => enabled, read), null)
  enabled = true
  assert.equal(await practise([course], { ...settings, telemetry: false }, () => enabled, read), null)
  assert.equal(reads, 0)
  assert.equal(
    await practise(
      [course],
      settings,
      () => enabled,
      () => {
        enabled = false
        return read()
      },
    ),
    null,
  )
  assert.equal(reads, 1)
})

test('repeat evidence requires two compatible finishes for the same call, span, device and revision', () => {
  assert.equal(apex.approach, 'downhill')
  assert.equal(apex.direction, 'right')
  assert.deepEqual(history([run]), [])
  assert.deepEqual(history([{ ...run, corners: [incident, incident] }]), [])
  for (const controls of [
    { ...setup, device: 'touch' },
    { ...setup, abs: !setup.abs },
    { ...setup, device: 'mixed' },
    {},
  ])
    assert.deepEqual(history([run, { ...run, controls }]), [])
  for (const change of [
    { near: false },
    { call: 2 },
    { grade: 6 },
    { meters: 0 },
    { surface: null },
    { span: 1 },
    { locks: 1 },
  ])
    assert.deepEqual(history([run, { ...run, corners: [{ ...incident, ...change }] }]), [])
  assert.deepEqual(history([run, run], 'saved@g2'), [])
  assert.deepEqual(history([run, run, ...Array(8).fill({ ...run, corners: [] })]), [])
  assert.deepEqual(history([]), [])
})

test('a close downhill gravel option can be highlighted without mutating rank, disallowed paths or stored preferences', async () => {
  const options = [base, course]
  const copy = structuredClone(options)
  const matches = history([run, run])
  const result = await practise(
    options,
    settings,
    () => true,
    async () => matches,
  )
  assert.equal(result.index, 1)
  assert.equal(result.pattern.incident, 'brake lock')
  assert.equal(result.bends[0].meters, apex.meters)
  assert.deepEqual(options, copy)
  assert.equal(recommend([base], matches), null)
  assert.equal(recommend([base, { ...course, selection: { loss: 1 } }], matches), null)
  assert.equal(recommend([{ ...course, fictional: true }], matches), null)
  assert.deepEqual(
    bends({
      ...course,
      surfaceSpans: [
        { surface: 'dirt', end: 0.2 },
        { surface: 'gravel', end: 1 },
      ],
    }),
    [],
  )
  const reverse = { ...course, facts: { reversed: true } }
  assert.equal(bends(reverse)[0].direction, 'left')
  assert.equal(bends(reverse)[0].approach, 'uphill')
  assert.equal(recommend([reverse], matches), null)
})

test('practice histories stay within the current ruleset on the same saved course', () => {
  const legacy = { ...setup }
  for (const field of ['precision', 'flickShift', 'handlingV2']) delete legacy[field]
  assert.equal(history(Array(2).fill({ ...run, controls: legacy })).length, 1)
  const next = preferences({ telemetry: true })
  const pair = Array(2).fill({ ...run, controls: { ...next, device: 'keyboard' } })
  assert.equal(patterns(course, 'saved@g1@handling-2', pair, next).length, 1)
  assert.deepEqual(patterns(course, 'saved@g1@handling-2', Array(2).fill({ ...run, controls: legacy }), next), [])
  assert.deepEqual(patterns(course, 'saved@g1', pair, next), [])
  assert.deepEqual(patterns(course, 'saved@g1@handling-2', pair, settings), [])
})
