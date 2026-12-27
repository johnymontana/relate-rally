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

test('early calls include the tight linked turn on the snow approach and retain it while slowing', async (t) => {
  const { stages } = await import('../scripts/stage-replay.mjs')
  const { paceNotes, measure } = await import('./graph/course.js')
  const previous = prefs.earlyCalls
  t.after(() => { prefs.earlyCalls = previous })
  prefs.earlyCalls = true
  for await (const { id, road } of stages()) {
    if (id !== 'pikes') continue
    const samples = measure(road.samples)
    const calls = paceNotes(samples)
    const nodes = {}
    const draw = instruments({
      querySelector(selector) {
        return (nodes[selector] = { style: {}, classList: { toggle() {} } })
      },
    }, {
      length: road.length,
      surfaceSpans: road.surfaceSpans,
      noteAt(s) {
        const note = calls.find((n) => samples[n.seq].meters > s)
        return { ...note, distance: samples[note.seq].meters - s }
      },
    })
    for (const model of [0, 3]) {
      const car = { s: 11140, u: 100 / 3.6, model, road }
      draw.reset()
      draw(car, idle(), 0)
      assert.match(nodes['#turn'].innerHTML, /5$/)
      assert.match(nodes['#after'].innerHTML, /INTO.*1$/)
      assert.match(nodes['#surface'].textContent, /snow → ice/)
      assert.equal(nodes['#after'].hidden, false)
      draw({ ...car, s: 11160, u: 12 }, idle(), 100)
      assert.equal(nodes['#after'].hidden, false)
      draw({ ...car, reverse: true }, idle(), 200)
      assert.equal(nodes['#after'].hidden, true)
    }
    return
  }
  assert.fail('Missing Pikes stage')
})

test('axle warnings distinguish front push from rear slip while ABS is active', (t) => {
  const previous = prefs.tyreFeedback
  t.after(() => { prefs.tyreFeedback = previous })
  prefs.tyreFeedback = true
  const { draw, nodes } = hud()
  const grip = { lock: 0, spin: 0, angle: 0.01 }
  const slide = { ...grip, angle: 0.2 }
  const car = { s: 80, u: 15, absActive: true, front: slide, rear: grip }
  draw(car, idle(), 0)
  assert.equal(draw(car, idle(), 80), 'front')
  assert.equal(nodes.grip.textContent, 'ABS')
  assert.equal(nodes.tyres.textContent, 'FRONT')
  const oversteer = { ...car, front: grip, rear: slide }
  draw(oversteer, idle(), 120)
  assert.equal(draw(oversteer, idle(), 200), 'rear')
  assert.equal(nodes.tyres.textContent, 'REAR')
})

test('spoken calls wait for an offline voice, deduplicate and cancel on reset or reverse', async () => {
  const { localCalls } = await import('./co-driver.js')
  const voices = [{ lang: 'en-GB', localService: false }]
  const lines = []
  let cancelled = 0
  const voice = localCalls({
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text } },
    speechSynthesis: {
      getVoices: () => voices,
      speak: (line) => lines.push(line),
      cancel: () => cancelled++,
    },
  })
  const settings = { voice: true, sound: true, voiceVolume: 0.5 }
  const car = { s: 0, u: 10 }
  const say = () => voice.update(settings, car, '1', 'left 3')
  say()
  assert.equal(lines.length, 0)
  voices.push({ lang: 'en-US', localService: true })
  say()
  say()
  assert.equal(lines.length, 1)
  assert.equal(lines[0].voice, voices[1])
  voice.reset()
  say()
  car.reverse = true
  say()
  assert.equal(cancelled, 2)
  assert.equal(voice.speaking, false)
})

test('near-simultaneous turn and surface alerts wait for speech completion in either order', async () => {
  const { localCalls } = await import('./co-driver.js')
  for (const [first, second] of [['ice ahead', 'left 1'], ['left 1', 'ice ahead']]) {
    const lines = []
    const delivered = []
    const voice = localCalls({
      SpeechSynthesisUtterance: class { constructor(text) { this.text = text } },
      speechSynthesis: {
        getVoices: () => [{ lang: 'en', localService: true }],
        speak: (line) => lines.push(line),
        cancel: () => assert.fail('unexpected cancellation'),
      },
    })
    const settings = { voice: true, sound: true, voiceVolume: 1 }
    const say = (phrase) => voice.update(settings, { s: 50, u: 20 }, phrase, phrase, () => delivered.push(phrase))
    say(first)
    say(second)
    assert.equal(lines.length, 1)
    assert.equal(delivered.length, 0)
    lines[0].onend()
    say(second)
    assert.equal(lines[1].text, second)
    lines[1].onerror()
    assert.deepEqual(delivered, [first])
    assert.equal(voice.speaking, false)
  }
})

test('a downhill ice approach enlarges a single tight call earlier even with audio muted', (t) => {
  const saved = { sound: prefs.sound, earlyCalls: prefs.earlyCalls }
  t.after(() => Object.assign(prefs, saved))
  const { nodes } = hud()
  const car = { s: 20, u: 26, model: 0, road: { at: () => ({ slope: -0.08, surface: 'ice', curvature: 0.1 }) } }
  prefs.sound = false
  prefs.earlyCalls = true
  const root = { querySelector: (selector) => nodes[selector.slice(1)] }
  const isolated = instruments(root, {
    length: 1000,
    surfaceSpans: [{ surface: 'ice', end: 1 }],
    noteAt: (s) => s < 240 ? { direction: 'left', grade: 1, distance: 240 - s }
      : { direction: 'finish', grade: 0, distance: 1000 - s },
  })
  isolated(car, idle(), 0)
  assert.ok(nodes.turn.classes.has('tight'))
  prefs.earlyCalls = false
  isolated(car, idle(), 100)
  assert.ok(!nodes.turn.classes.has('tight'))
})
