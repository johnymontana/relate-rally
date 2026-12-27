// Coordinates are CSS pixels inside the safe area. Leave a lane down the middle
// for the car and instruments, even when both thumbs are lifted or moved inward.
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))

export function padLayout(width, height, settings, preview = false) {
  const { mode, pedals, leftHanded, manual, size = 1, inset = 0, lift = 0 } = settings
  const lane = Math.min(width - 194, width < 350 ? 104 : width < 480 ? 118 : 146)
  const margin = clamp(Math.min(38, width * 0.032) + (width * inset) / 100, 3, (width - lane) / 2 - 94)
  const room = (width - lane) / 2 - margin
  // A practice area has no timer or map. Size its controls like a phone
  // and use the space above them to demonstrate the lift adjustment.
  const scale = clamp(Math.min(width, preview ? 390 : height) / 390, 0.86, 1.28) * size
  const pod = Math.min(room, Math.max(94, 156 * scale))
  const gap = Math.min(10 * scale, pod - 88)
  const key = (pod - gap) / 2
  const row = clamp(48 * scale, 44, Math.min(key, height * 0.15))
  const base = clamp(height * 0.055, 8, 50)
  const space = height - (preview ? 8 : height * 0.27) - row - gap
  const bottom = Math.min(base + (height * lift) / 100, Math.max(4, space - 86))
  const available = Math.max(68, space - bottom)
  const pedalLimit = preview ? available : height * 0.34
  const pedalHeight = Math.min(available, clamp((pedals === 'buttons' ? 86 : 114) * scale, 80, pedalLimit))
  const top = height - bottom - pedalHeight
  const boxes = {}

  function place(name, x, y, w, h) {
    boxes[name] = { x: leftHanded ? width - x - w : x, y, w, h }
  }
  const right = width - margin - pod
  place('reverse', right, top - row - gap, key, row)
  place('hand', right + key + gap, top - row - gap, key, row)
  // With both thumbs free for pedals, tilt always gets independent controls.
  if (mode === 'tilt') {
    const pedalWidth = key * 1.3
    place('brake', margin, top, pedalWidth, pedalHeight)
    place('gas', width - margin - pedalWidth, top, pedalWidth, pedalHeight)
  } else if (pedals === 'rocker') {
    place('rocker', right, top, pod, pedalHeight)
  } else {
    place('brake', right, top, key, pedalHeight)
    place('gas', right + key + gap, top, key, pedalHeight)
  }

  const steerHeight =
    mode === 'wheel'
      ? Math.min(pod, preview ? available : Math.max(90, height * 0.36), available)
      : Math.min(pedalHeight, Math.max(74, 92 * scale))
  const steeringTop = top + (pedalHeight - steerHeight) * 0.5
  if (mode === 'wheel') {
    place('wheel', margin + (pod - steerHeight) / 2, height - bottom - steerHeight, steerHeight, steerHeight)
  } else if (mode === 'arrows') {
    // Mirror the pod as a unit so left and right retain their meanings.
    const start = leftHanded ? right : margin
    boxes.left = { x: start, y: steeringTop, w: key, h: steerHeight }
    boxes.right = { x: start + key + gap, y: steeringTop, w: key, h: steerHeight }
  } else if (mode !== 'tilt') {
    place('pad', margin, steeringTop, pod, steerHeight)
  }
  if (manual) {
    const y = Math.min(top, boxes.wheel?.y ?? top) - gap - row
    const start = leftHanded ? right : margin
    boxes.shiftDown = { x: start, y, w: key, h: row }
    boxes.shiftUp = { x: start + key + gap, y, w: key, h: row }
  }
  return boxes
}

export function steer(travel, { deadzone = 0.04, sensitivity = 1 }) {
  const fraction = (Math.abs(travel) - deadzone) / (1 - deadzone)
  if (fraction <= 0) return 0
  // Shallow at centre for small corrections. Every setting can still reach lock.
  return Math.sign(travel) * Math.min(1, fraction) ** (1.45 / sensitivity)
}

const angleAtLock = Math.PI * 0.65
function wheel(contact, dx, dy, radius) {
  // Skip the hub and re-anchor after crossing it. A drag through the centre
  // should never be interpreted as a half-turn.
  if (Math.hypot(dx, dy) < 0.3 * radius) {
    contact.angle = null
  } else {
    const angle = Math.atan2(dy, dx)
    const delta = angle - (contact.angle ?? angle)
    const turn = Math.atan2(Math.sin(delta), Math.cos(delta))
    // One fast sample can skip over the hub entirely.
    if (Math.abs(turn) < Math.PI * 0.85) contact.turn = clamp(contact.turn + turn / angleAtLock, -1, 1)
    contact.angle = angle
  }
  return contact.turn
}

// Keep the original anchor through minor browser chrome changes. A
// displaced control under an active finger needs a deliberate re-grip.
export function displaced(before, after, controls, dx = 0, dy = 0) {
  for (const name of controls) {
    const a = before[name],
      b = after?.[name]
    if (!b) return true
    const x = dx + b.x - a.x,
      y = dy + b.y - a.y
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(x + b.w - a.w), Math.abs(y + b.h - a.h)) > 8)
      return true
  }
  return false
}

// Capture belongs to a pointer, not to an action. Two fingers can hold different
// pressures on the same pedal or cross from one to the other without a latch.
export function touchInput(boxes, settings, width) {
  const contacts = new Map()
  let serial = 0
  const split = settings.precision && (settings.pedals ?? 'split') === 'split' && settings.mode !== 'tilt'
  function sample(contact, x, y) {
    const { control, origin } = contact
    const box = boxes[control]
    const dx = x - (box.x + box.w / 2)
    const dy = y - (box.y + box.h / 2)
    switch (control) {
      case 'pad': {
        // Allow full lock towards the screen edge from an off-centre start,
        // keeping the original touchdown fixed even during a long slide.
        const room = x < origin ? origin : width - origin
        const full = box.w * 0.39
        const travel = Math.min(full, Math.max(settings.precision ? 1 : 10, room * 0.9))
        let delta = x - origin
        if (settings.precision && travel < full) {
          // Equal small corrections in both directions. Use the remaining
          // space to compress only the outer part of the edgeward stroke.
          const knee = Math.min(20, travel * 0.9)
          const outer = Math.max(0, Math.abs(delta) - knee)
          delta += Math.sign(delta) * outer * (full - travel) / (travel - knee)
        }
        contact.side = steer(delta / (settings.precision ? full : travel), settings)
        if (settings.manual && settings.flickShift && !contact.shifted) {
          const rise = contact.startY - y
          if (Math.abs(rise) >= Math.max(35, 0.42 * box.h)) {
            contact.shifted = true
            return Math.sign(rise)
          }
        }
        break
      }
      case 'wheel':
        contact.side = steer(wheel(contact, dx, dy, box.w / 2), settings)
        break
      case 'left':
      case 'right':
        contact.side = x < (boxes.left.x + boxes.right.x + box.w) / 2 ? -1 : 1
        break
      case 'gas':
      case 'brake': {
        const digital = settings.pedals === 'buttons'
        let pedal = control
        let pressure = digital ? 1 : clamp(0.5 - dy / (0.84 * box.h), 0, 1)
        if (!digital && settings.mode !== 'tilt') {
          const middle = (boxes.gas.x + boxes.brake.x + box.w) / 2
          const offset = (x - middle) * Math.sign(boxes.gas.x - boxes.brake.x)
          if (split) {
            // Keep ownership through the 5 px neutral strip. A thumb that
            // reaches the upper row releases, never pulling handbrake or R.
            const gap = box.y - boxes.hand.y - boxes.hand.h
            if (offset > 2.5) pedal = 'gas'
            else if (offset < -2.5) pedal = 'brake'
            else pedal = contact.pedal ?? control
            contact.pedal = pedal
            pressure *= clamp((Math.abs(offset) - 2.5) / 7, 0, 1)
            pressure *= clamp((y - box.y + gap) / (0.75 * gap), 0, 1)
          } else pedal = x < middle === boxes.gas.x < middle ? 'gas' : 'brake'
        }
        contact.gas = contact.brake = 0
        contact[pedal] = pressure
        break
      }
      case 'rocker': {
        const axis = clamp((Math.abs(dy) / box.h - 0.07) / 0.36, 0, 1)
        contact.gas = dy < 0 ? axis : 0
        contact.brake = dy > 0 ? axis : 0
        break
      }
    }
  }
  function read() {
    const input = { side: 0, gas: 0, brake: 0, hand: false }
    for (const finger of contacts.values()) {
      // Most recent steering contact wins. Releasing it restores the earlier thumb.
      if (finger.side != null) input.side = finger.side
      if (finger.control === 'hand') input.hand = true
      if (finger.pedal) {
        input.split ??= []
        input.split.push({ id: finger.id, pedal: finger.pedal, pressure: finger[finger.pedal] })
      }
      if (finger.gas > input.gas) input.gas = finger.gas
      if (finger.brake > input.brake) input.brake = finger.brake
    }
    return input
  }
  return {
    start(id, control, x, y) {
      const contact = { id: ++serial, control, origin: x, startY: y, turn: 0 }
      contacts.set(id, contact)
      sample(contact, x, y)
      const input = read()
      if (control === 'reverse') input.reverse = true
      if (control === 'shiftUp') input.shift = 1
      if (control === 'shiftDown') input.shift = -1
      return input
    },
    move(id, x, y) {
      const contact = contacts.get(id)
      if (!contact) return
      const shift = sample(contact, x, y)
      const input = read()
      if (shift) input.shift = shift
      return input
    },
    end(id) {
      if (contacts.delete(id)) return read()
    },
    clear() {
      contacts.clear()
      return read()
    },
  }
}
