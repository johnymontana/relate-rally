import test from 'node:test'
import assert from 'node:assert/strict'
import { debrief, instruments } from './instruments.js'
import { prefs } from './ui.js'
import { idle } from './controls.js'
import { report } from './graph/telemetry.js'

function hud(context) {
  const nodes = {}
  const root = {
    querySelector(selector) {
      const classes = new Set()
      return (nodes[selector.slice(1)] = {
        style: {},
        classList: { toggle: (key, flag) => (flag ? classes.add(key) : classes.delete(key)) },
        classes,
      })
    },
  }
  const draw = instruments(root, {
    length: 500,
    context,
    surfaceSpans: [
      { surface: 'asphalt', end: 0.4 },
      { surface: 'gravel', end: 1 },
    ],
    noteAt(s) {
      if (s < 140) return { distance: 140 - s, direction: 'left', grade: 4 }
      if (s < 185) return { distance: 185 - s, direction: 'right', grade: 1 }
      return { distance: 500 - s, direction: 'finish', grade: 0 }
    },
  })
  return { nodes, draw }
}

test('linked hairpin preview, surface warnings and backtracking respect exact boundaries', () => {
  const { draw, nodes } = hud()
  const car = { s: 0, u: 18 }
  draw(car, idle(), 0)
  assert.equal(nodes.surface.textContent, 'asphalt')
  assert.equal(nodes.after.hidden, true)
  draw({ ...car, s: 47 }, idle(), 100)
  assert.equal(nodes.after.hidden, false)
  assert.match(nodes.after.innerHTML, /INTO.*1$/)
  draw({ ...car, s: 140 }, idle(), 200)
  assert.equal(nodes.surface.textContent, 'asphalt → gravel 60 m')
  assert.ok(nodes.turn.classes.has('tight'))
  draw({ ...car, s: 200 }, idle(), 300)
  assert.equal(nodes.surface.textContent, 'gravel')
  assert.equal(nodes.after.innerHTML, '')
  draw({ ...car, s: 201, u: -1, reverse: true }, idle(), 400)
  assert.equal(nodes.surface.textContent, 'gravel → asphalt 1 m')
  draw({ ...car, s: 145, u: -2, reverse: true }, idle(), 500)
  assert.equal(nodes.surface.textContent, 'asphalt')
  assert.ok(nodes.turn.classes.has('tight'))
})

test('brake and gas levels remain independent while steering, with short grip warnings', () => {
  const { draw, nodes } = hud()
  const car = { s: 10, u: 20 }
  draw({ ...car, lock: 0.64 }, { ...idle(), side: -0.5, gas: 0.42, brake: 0.33 }, 1000)
  assert.equal(nodes['gas-meter'].style.transform, 'scaleX(0.42)')
  assert.equal(nodes['brake-meter'].style.transform, 'scaleX(0.33)')
  assert.equal(nodes.balance.style.left, '26%')
  for (const [time, extra, expected] of [
    [1100, {}, 'LOCK'],
    [1200, {}, ''],
    [1300, { absActive: true }, 'ABS'],
    [1500, { tcActive: true }, 'TC'],
    [1600, { slip: 0.9 }, 'SLIDE'],
    [1700, { spinSlip: 1 }, 'SPIN'],
  ]) {
    draw({ ...car, ...extra }, idle(), time)
    assert.equal(nodes.grip.textContent, expected)
  }
})

test('the debrief shows the braking point and compares prior controls as escaped text', () => {
  const controls = {
    mode: 'pad',
    sensitivity: 1,
    profile: 'sport',
    livery: 1,
    assist: 'light',
    abs: true,
    pedals: 'split',
  }
  const corner = {
    count: 3,
    near: true,
    grade: 2,
    direction: 'left',
    meters: 120,
    brakeAt: 39,
    surface: 'gravel',
    impacts: 0,
    off: 0,
    corrections: 2,
  }
  const run = { seconds: 71, controls, corners: [corner] }
  const earlier = { ...run, seconds: 72, controls: { ...controls, mode: '<img>', profile: '<script>' } }
  const html = debrief(report(run, [earlier]))
  assert.match(html, /39 m before apex/)
  assert.match(html, /Compare setups \(2\)/)
  assert.match(html, /1.00 s quicker/)
  assert.match(html, /Spanning Tree/)
  assert.doesNotMatch(html, /<(script|img)>/)
  assert.equal(debrief(null), '')
})

test('context can be hidden or reset without replacing the linked bend or its remaining distance', (t) => {
  const original = prefs.contextNotes
  t.after(() => {
    prefs.contextNotes = original
  })
  const { draw, nodes } = hud([{ start: 40, end: 90, label: 'After bridge' }])
  const car = { s: 50, u: 17 }
  prefs.contextNotes = true
  draw(car, idle(), 0)
  const arrow = nodes.turn.innerHTML,
    following = nodes.after.innerHTML
  assert.equal(nodes['pace-context'].textContent, 'After bridge')
  assert.equal(nodes.meters.textContent, '90 m')
  prefs.contextNotes = false
  draw(car, idle(), 50)
  assert.equal(nodes['pace-context'].hidden, true)
  assert.equal(nodes.turn.innerHTML, arrow)
  assert.equal(nodes.after.innerHTML, following)
  draw.reset(50)
  prefs.contextNotes = true
  draw(car, idle(), 100)
  assert.equal(nodes['pace-context'].hidden, true)
})
