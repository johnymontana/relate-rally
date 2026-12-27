import { steer } from './pad-model.js'
import { cars } from './cars.js'

export const profiles = {
  beginner: { assist: 'strong', abs: true, tc: true, counter: true, manual: false },
  sport: { assist: 'light', abs: true, tc: false, counter: false, manual: false },
  simulation: { assist: 'off', abs: false, tc: false, counter: false, manual: true },
}

export const ranges = {
  sensitivity: [0.5, 1.8, 0.05],
  deadzone: [0, 0.15, 0.01],
  returnRate: [0.5, 2, 0.05],
  size: [0.8, 1.25, 0.05],
  opacity: [0.4, 1, 0.05],
  lift: [0, 15, 1],
  inset: [0, 8, 1],
  motion: [0, 1, 0.1],
  tyreVolume: [0, 1, 0.05],
  voiceVolume: [0, 1, 0.05],
}

// Also used to restore only these four options on an existing profile.
export const drivingDefaults = {
  precision: true,
  handlingV2: true,
  earlyCalls: true,
  tyreFeedback: true,
}

const defaults = {
  ...profiles.sport,
  ...drivingDefaults,
  mode: 'pad',
  pedals: 'split',
  flickShift: false,
  voice: false,
  tyreVolume: 0.6,
  voiceVolume: 0.9,
  leftHanded: false,
  size: 1,
  opacity: 0.85,
  lift: 0,
  inset: 0,
  sensitivity: 1,
  deadzone: 0.04,
  returnRate: 1,
  haptics: false,
  telemetry: false,
  contextNotes: true,
  motion: 0.7,
  sound: true,
  units: 'km',
  camera: 0,
  quality: 'auto',
  livery: 0,
}

const choices = {
  mode: ['pad', 'arrows', 'tilt', 'wheel'],
  pedals: ['split', 'rocker', 'buttons'],
  assist: ['off', 'light', 'strong'],
  units: ['km', 'mi'],
  camera: [0, 1, 2],
  quality: ['low', 'auto', 'high'],
  livery: cars.map((_, index) => index),
}

export function profileFor(settings) {
  return (
    Object.keys(profiles).find((name) =>
      Object.entries(profiles[name]).every(([key, value]) => settings[key] === value),
    ) ?? 'custom'
  )
}

// Local storage can contain old settings (including boolean road assistance).
export function preferences(saved) {
  const settings = { ...defaults }
  for (const key of Object.keys(defaults)) {
    const value = saved?.[key]
    if (choices[key]) {
      if (choices[key].includes(value)) settings[key] = value
    } else if (ranges[key]) {
      const [min, max] = ranges[key]
      if (Number.isFinite(value)) settings[key] = Math.max(min, Math.min(max, value))
    } else if (typeof value === 'boolean') settings[key] = value
  }
  if (saved?.assist === false) settings.assist = 'off'
  if (settings.mode === 'tilt' && settings.pedals === 'rocker') settings.pedals = 'split'
  settings.profile = profileFor(settings)
  return settings
}

export const tick = 1 / 120
export const idle = () => ({ side: 0, gas: 0, brake: 0, hand: 0, shift: 0, reverse: false })

function approach(value, target, change) {
  return value + Math.max(-change, Math.min(change, target - value))
}

export function keyboard(keys, code) {
  const has = (a, b) => keys.has(a) || keys.has(b)
  return {
    side: +has('KeyD', 'ArrowRight') - has('KeyA', 'ArrowLeft'),
    gas: +has('KeyW', 'ArrowUp'),
    brake: +has('KeyS', 'ArrowDown'),
    hand: +keys.has('Space'),
    shift: code === 'KeyE' ? 1 : code === 'KeyQ' ? -1 : 0,
    reverse: code === 'KeyV',
  }
}

export function gamepad(pad, settings, previous = []) {
  const pressed = pad.buttons.map((b) => b.pressed)
  const edge = (i) => pressed[i] && !previous[i]
  const side = steer(pad.axes[0] ?? 0, { ...settings, deadzone: Math.max(settings.deadzone, 0.09) })
  return {
    pressed,
    pause: edge(9),
    input: {
      side,
      gas: pad.buttons[7]?.value ?? 0,
      brake: pad.buttons[6]?.value ?? 0,
      hand: +!!pressed[0],
      shift: +!!edge(5) - +!!edge(4),
      reverse: !!edge(1),
    },
  }
}

// Input events and RAF timestamps share the performance time origin. Queue full
// snapshots per device, never per button, to keep simultaneous contacts independent.
export class Driver {
  constructor(settings) {
    this.settings = settings
    this.clear()
  }
  clear() {
    this.events = []
    this.sources = new Map()
    this.value = idle()
    this.pedals = new Map()
    this.remainder = 0
  }
  send(source, input, time = performance.now()) {
    // Epoch-based event stamps on older browsers need conversion. A later
    // multi-touch snapshot can contain an earlier coalesced pointer sample.
    if (time > 1e12) time -= performance.timeOrigin
    time = Math.max(time, this.events.at(-1)?.time ?? 0)
    this.events.push({ source, input, time })
  }
  sample(until) {
    const { sources, settings, events, value } = this
    value.shift = 0
    value.reverse = false
    let handTap = 0
    while (events.length && events[0].time <= until + 1e-6) {
      const { source, input } = events.shift()
      sources.set(source, input)
      if (input.shift) value.shift = input.shift
      if (input.reverse) value.reverse = true
      handTap = Math.max(handTap, +input.hand || 0)
    }
    let target = 0,
      digital = false
    value.gas = value.brake = 0
    value.hand = handTap
    for (const [source, state] of sources) {
      if (source === 'touch' && state.split) {
        // A fast swipe can cross the whole neutral band between two ticks.
        // Give only that finger one coast tick, then at most 50% on the
        // next tick. Fresh taps and a second finger remain immediate.
        for (const { id, pedal, pressure } of state.split) {
          const previous = this.pedals.get(id)
          const crossed = previous && previous.pedal !== pedal && previous.pressure > 0
          const applied = crossed ? 0 : previous?.crossed ? Math.min(0.5, pressure) : pressure
          value[pedal] = Math.max(value[pedal], applied)
          this.pedals.set(id, { pedal, pressure: applied, crossed })
        }
        for (const id of this.pedals.keys()) {
          if (!state.split.some((finger) => finger.id === id)) this.pedals.delete(id)
        }
      } else {
        if (source === 'touch') this.pedals.clear()
        value.gas = Math.max(value.gas, state.gas || 0)
        value.brake = Math.max(value.brake, state.brake || 0)
      }
      value.hand = Math.max(value.hand, +state.hand || 0)
      if (Math.abs(state.side) > Math.abs(target)) {
        target = state.side
        digital = source === 'keys' || (source === 'touch' && settings.mode === 'arrows')
      }
    }
    // A reversal skips the return spring, so a flick doesn't wait on two ramps.
    if (!target) value.side = approach(value.side, 0, tick * 7 * settings.returnRate)
    else if (digital) {
      if (value.side * target < 0) value.side = 0
      value.side = approach(value.side, target, tick * 4.6 * settings.sensitivity)
    } else value.side = target
    return value
  }
  advance(now, seconds, step) {
    this.remainder += Math.max(0, Math.min(0.25, seconds))
    while (this.remainder + 1e-10 >= tick) {
      this.remainder -= tick
      const boundary = now - this.remainder * 1000
      if (step(this.sample(boundary), boundary) === false) break
    }
  }
}
