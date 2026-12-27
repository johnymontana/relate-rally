import { materials } from './materials.js'

// Advisory only. Preserve the generated grade and exact material boundaries.
// Integrate braking work back from turn-in, allowing some grip for steering.
export function brakingLead(car, note, linked) {
  if (!car.road || car.reverse || car.u < 3 || note.direction === 'finish') return 0
  const { road, model, u } = car
  const gap = linked ? linked.distance + 0.01 : 0
  const apex = car.s + note.distance + gap
  const corner = road.at(apex)
  const mu = materials[corner.surface].grip[model]
  const radius = [0, 10, 16, 24, 36, 60, 100][linked?.grade ?? note.grade]
  const targetSquared = Math.min(radius, 1 / Math.max(0.001, Math.abs(corner.curvature))) * 6.5 * mu
  let energy = (u * u - targetSquared) / 2
  if (energy <= 0) return 0
  let distance = 0
  // Bounded even when accelerating towards a very steep descent.
  while (energy > 0 && distance < 360) {
    const p = road.at(Math.max(0, apex - distance - 4))
    const available = materials[p.surface].grip[model] * 0.65 * Math.cos(p.slope)
    const decel = Math.max(1.2, 9.81 * (available + Math.sin(p.slope)))
    distance += Math.min(8, energy / decel)
    energy -= 8 * decel
  }
  // Allow two seconds for recognition and leave 24 m for turn-in.
  return Math.min(400, distance + 2 * u + 24) - gap
}

// Never select the browser's default voice implicitly. It may use a server.
export function localCalls(host = globalThis) {
  const synth = host.speechSynthesis
  let active, last = '', prior = -1
  function cancel() {
    const interrupted = active
    active = null
    if (interrupted) synth.cancel()
  }
  function update(settings, car, key, phrase, delivered) {
    if (!settings.voice || !settings.sound || !settings.voiceVolume || !synth || !host.SpeechSynthesisUtterance ||
        car.reverse || car.s < prior - 0.1 || car.u < 0) {
      cancel()
      prior = car.s
      return
    }
    prior = car.s
    // Re-evaluate pending calls against the current position on each draw.
    // Do not interrupt a surface warning with the bend one frame later.
    if (active || !phrase || key === last) return
    const voice = synth.getVoices().find((v) => v.localService && /^en\b/i.test(v.lang))
    if (!voice) return
    const line = new host.SpeechSynthesisUtterance(phrase)
    line.voice = voice
    line.volume = settings.voiceVolume
    line.rate = 1.15
    line.onend = () => {
      if (active !== line) return
      active = null
      last = key
      delivered?.()
    }
    line.onerror = () => {
      if (active === line) {
        active = null
        last = key // avoid retrying a failed utterance on every frame
      }
    }
    active = line
    try {
      synth.speak(line)
    } catch {
      line.onerror()
    }
  }
  return {
    update,
    get speaking() { return Boolean(active) },
    reset() {
      cancel()
      last = ''
      prior = -1
    },
  }
}

// The onset and release thresholds differ, so a catch does not flash on and
// off at the edge of saturation. A locked wheel is useful even at low yaw.
export function tyreState(car, previous = '') {
  if (!car.front || !car.rear || Math.abs(car.u) < 3) return ''
  function severity(axle) {
    const usage = axle.capacity ? Math.hypot(axle.x, axle.y) / axle.capacity : 1
    return Math.max(axle.lock, axle.spin, Math.abs(axle.angle) * Math.min(1, usage) * 3)
  }
  const front = severity(car.front)
  const rear = severity(car.rear)
  if (Math.max(front, rear) < (previous ? 0.24 : 0.36)) return ''
  if (Math.abs(front - rear) < 0.06) return 'both'
  return front > rear ? 'front' : 'rear'
}
