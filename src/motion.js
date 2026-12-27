import { materials as roadMaterials } from './materials.js'
import { steer } from './pad-model.js'

// Project gravity onto the right edge of the current screen. Euler gamma
// alone reverses at the device's vertical position and ignores landscape.
export function tiltDegrees({ beta, gamma }, rotation = 0) {
  if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return null
  const rad = Math.PI / 180
  const right =
    Math.cos(rotation * rad) * Math.sin(gamma * rad) * Math.cos(beta * rad) +
    Math.sin(rotation * rad) * Math.sin(beta * rad)
  return Math.asin(Math.min(1, Math.max(-1, right))) / rad
}

export async function requestTilt(host = window) {
  if (!host.isSecureContext || !host.DeviceOrientationEvent)
    return 'Tilt needs a supported browser and a secure connection. Thumb steering is active.'
  try {
    const sensor = host.DeviceOrientationEvent
    if (sensor.requestPermission && (await sensor.requestPermission()) !== 'granted') throw Error()
    return ''
  } catch {
    return 'Motion access denied. Thumb steering is active.'
  }
}

// A session lasts one uninterrupted stint. Re-zero on rotation or resume,
// with no persisted sensor data. Fail closed if permission silently expires.
export function motionSteering(settings, send, fallback, host = window, onReady) {
  let zero,
    angle,
    rotation,
    last,
    timeout,
    cadence,
    filtered = 0
  function stop() {
    host.clearTimeout(timeout)
    host.removeEventListener('deviceorientation', read)
  }
  function stale() {
    stop()
    send(0)
    fallback()
  }
  function watchdog(delay) {
    host.clearTimeout(timeout)
    timeout = host.setTimeout(stale, delay)
  }
  function center() {
    zero = angle
    filtered = 0
    send(0)
  }
  function read(event) {
    const next = host.screen?.orientation?.angle ?? host.orientation ?? 0
    const sample = tiltDegrees(event, next)
    if (sample === null) return
    angle = sample
    const now = host.performance.now()
    if (next !== rotation || zero == null) center()
    rotation = next
    const gain = 1 - Math.exp(-Math.min(100, now - (last ?? now)) / 32)
    filtered += (angle - zero - filtered) * gain
    send(steer(filtered / 32, settings))
    // Allow slow sensors several sample periods while promptly neutralising a
    // fast stream that stopped mid-corner. The race pauses on fallback.
    if (last != null && now > last) {
      const interval = now - last
      cadence = cadence == null ? interval : cadence + (interval - cadence) * 0.2
    }
    if (last == null) onReady?.()
    last = now
    watchdog(Math.min(600, Math.max(180, (cadence ?? 100) * 5)))
  }
  host.addEventListener('deviceorientation', read)
  watchdog(2200)
  return { stop, center }
}

// Short discrete cues, capped even on sustained gravel or a locked axle.
export function hapticFeedback(device = navigator) {
  let next = 0,
    nextRough = 0,
    gear,
    locked = false,
    active = false
  return {
    update(car, surface, now, hit = false) {
      if (!device.vibrate) return
      const lock = car.lock > 0.25 || car.absActive
      const shift = gear != null && gear !== car.gear
      const rough = roadMaterials[surface].loose && Math.abs(car.u) > 9 && now >= nextRough
      const duration = hit ? 65 : lock && !locked ? 26 : shift ? 14 : rough ? 7 : 0
      gear = car.gear
      locked = lock
      if (duration && (hit || now >= next)) {
        try {
          active = !!device.vibrate(duration)
        } catch {}
        nextRough = now + 440
        if (duration !== 7) next = now + 160
      }
    },
    clear() {
      if (active) {
        try {
          device.vibrate(0)
        } catch {}
      }
      active = locked = false
      gear = undefined
      next = nextRough = 0
    },
  }
}
