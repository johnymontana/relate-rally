import { cars } from './cars.js'
import { materials } from './materials.js'
import { CatmullRomCurve3, Vector3 } from 'three'
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
export const blend = (a, b, f) => a + (b - a) * f
export const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x))

// Local tangent approximation. Use a floating origin to avoid losing the
// centimeter-scale road/suspension offsets in WebGL's float32 coordinates.
export function project(route, stationing = false) {
  const [lon, lat, alt] = route[0],
    sx = 111320 * Math.cos((lat * Math.PI) / 180),
    sz = 111132
  const curve = new CatmullRomCurve3(
    route.map(([x, z, y]) => new Vector3((x - lon) * sx, y - alt, (lat - z) * sz)),
  )
  curve.arcLengthDivisions = 4 * route.length
  const samples = curve.getSpacedPoints(Math.ceil(curve.getLength() / 2.7))
  const points = samples.map((p, i) => {
    const q = p.clone().multiplyScalar(4)
    for (const n of [-1, 1]) {
      q.addScaledVector(samples[clamp(i + n, 0, samples.length - 1)], 2)
      q.add(samples[clamp(i + 2 * n, 0, samples.length - 1)])
    }
    return { x: q.x / 10, y: q.y / 10, z: q.z / 10 }
  })
  const geo = { points, lon, lat, alt, sx, sz }
  if (stationing) {
    // Apply the same piecewise arc table Three used to place the samples.
    // This follows the ordered spline even where it crosses itself.
    const arc = curve.getLengths()
    const last = arc.length - 1
    geo.sampleIndices = route.map((_, i) => {
      const t = (i * last) / (route.length - 1)
      const k = Math.min(last - 1, Math.floor(t))
      return (blend(arc[k], arc[k + 1], t - k) / arc[last]) * (points.length - 1)
    })
  }
  return geo
}

// Reversing a saved revision must keep the same tangent frame and samples.
// Reprojecting from the other end changes scale and even the sample count.
export function courseGeo(course) {
  if (course.frozen) {
    const { points, ...frame } = course.frozen
    return { ...frame, points: course.facts?.reversed ? points.toReversed() : points }
  }
  if (!course.facts?.reversed) return project(course.route, !!course.visits?.length)
  const geo = project(course.route.toReversed())
  geo.points.reverse()
  return geo
}

// Mesh vertices and tyre positions share the same banked road plane.
export function lateralPoint(p, d) {
  return { x: p.x + Math.cos(p.h) * d, y: p.y + p.bank * d, z: p.z + Math.sin(p.h) * d }
}

// Arc-length table from the traversed Relate path.
export class Road {
  constructor(graph, surface, handlingV2 = false) {
    this.handlingV2 = handlingV2
    this.length = graph.length
    this.surfaceSpans = graph.surfaceSpans?.length ? graph.surfaceSpans : [{ surface, end: 1 }]
    // Keep the shoulder and barrier geometry continuous across material changes.
    this.width = surface === 'gravel' || surface === 'dirt' ? 3.25 : 3.6
    this.geography = graph.geography
    this.widths = []
    for (const section of this.geography?.sections ?? []) {
      const width = section.width ? section.width / 2 : this.width
      const left = section.left ?? width,
        right = section.right ?? width
      const shoulder = section.shoulder ?? 0.8,
        bank = section.bank ?? 0
      const last = this.widths.at(-1)
      // Old saves retain their collision offset and symmetric carriageway.
      const profiled = section.left != null || section.shoulder != null || section.bank != null
      // The current body shells fit a 1.08 m half envelope. Reserve
      // another 6 cm for the near face of a guard post.
      const rail = profiled ? shoulder + 0.25 : 0.64
      const wall = profiled ? rail - 1.14 : -0.32
      if (
        !last ||
        last.left !== left ||
        last.right !== right ||
        last.shoulder !== shoulder ||
        last.bank !== bank ||
        last.rail !== rail
      )
        this.widths.push({ m: section.start, width, left, right, shoulder, bank, rail, wall })
    }
    this.widths.forEach(Object.freeze)
    this.tapers = []
    for (let i = 1; i < this.widths.length; i++) {
      const next = this.widths[i]
      const radius = Math.min(
        6,
        (next.m - this.widths[i - 1].m) / 2,
        ((this.widths[i + 1]?.m ?? this.length) - next.m) / 2,
      )
      this.tapers.push(Object.freeze({ start: next.m - radius, end: next.m + radius }))
    }
    Object.freeze(this.widths)
    Object.freeze(this.tapers)
    const pts = graph.points
    let d = 0
    this.samples = pts.map(({ x, y, z }, i) => {
      const a = pts[Math.max(0, i - 1)],
        b = pts[Math.min(pts.length - 1, i + 1)]
      d += Math.hypot(x - a.x, y - a.y, z - a.z)
      const h = Math.atan2(b.x - a.x, a.z - b.z),
        slope = Math.atan2(b.y - a.y, Math.hypot(b.x - a.x, b.z - a.z))
      return { x, y, z, d, h, slope }
    })
  }
  // Lateral distance is positive right. Bank is the rise per horizontal
  // metre to the right. Use the same interpolation for mesh and contact.
  crossAt(m) {
    if (!this.widths.length)
      return {
        width: this.width,
        left: this.width,
        right: this.width,
        bank: 0,
        shoulder: 0.8,
        rail: 0.64,
        wall: -0.32,
      }
    let lo = 0,
      hi = this.tapers.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (m >= this.tapers[mid].end) lo = mid + 1
      else hi = mid
    }
    const a = this.widths[lo],
      taper = this.tapers[lo]
    if (!taper || m <= taper.start) return a
    const b = this.widths[lo + 1],
      f = (m - taper.start) / (taper.end - taper.start)
    return {
      width: blend(a.width, b.width, f),
      left: blend(a.left, b.left, f),
      right: blend(a.right, b.right, f),
      bank: blend(a.bank, b.bank, f),
      shoulder: blend(a.shoulder, b.shoulder, f),
      rail: blend(a.rail, b.rail, f),
      wall: blend(a.wall, b.wall, f),
    }
  }
  widthAt(m, side = 0) {
    const p = this.crossAt(m)
    return side < 0 ? p.left : side > 0 ? p.right : p.width
  }
  // Collision distance is measured to the centre of the car. Draw the
  // obstacle beyond its 1.08 m body envelope on the same side of the road.
  limitAt(m, side) {
    const p = this.crossAt(m)
    return (side < 0 ? p.left : p.right) + p.wall
  }
  railAt(m, side, halfDepth = 0.07) {
    if (this.handlingV2) return side * (this.limitAt(m, side) + 1.08 + halfDepth)
    const p = this.crossAt(m)
    return side * ((side < 0 ? p.left : p.right) + p.rail)
  }
  surfaceAt(m) {
    // Spans from Relate end at fractions of the final, smoothed race distance.
    // Boundaries belong to the next span, even on a reset or while reversing.
    let lo = 0,
      hi = this.surfaceSpans.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (m < this.surfaceSpans[mid].end * this.length) hi = mid
      else lo = mid + 1
    }
    return this.surfaceSpans[lo].surface
  }
  at(m) {
    const pts = this.samples
    let i = clamp(Math.floor((m / this.length) * (pts.length - 1)), 0, pts.length - 2)
    while (i > 0 && pts[i].d > m) i--
    while (i < pts.length - 2 && pts[i + 1].d < m) i++
    const a = pts[i],
      b = pts[i + 1],
      f = clamp((m - a.d) / (b.d - a.d || 1), 0, 1)
    const h = a.h + wrap(b.h - a.h) * f,
      slope = blend(a.slope, b.slope, f)
    const ext = m - clamp(m, 0, this.length)
    return {
      x: blend(a.x, b.x, f) + ext * Math.sin(h),
      y: blend(a.y, b.y, f) + ext * Math.sin(slope),
      z: blend(a.z, b.z, f) - ext * Math.cos(h),
      h,
      slope,
      ...this.crossAt(m),
      surface: this.surfaceAt(m),
      curvature: wrap(b.h - a.h) / (b.d - a.d || 1),
    }
  }
  point(s, d) {
    const p = this.at(s)
    return Object.assign(p, lateralPoint(p, d))
  }
}

const ratios = [3.4, 2.26, 1.71, 1.35, 1.1, 0.91]
const wheelbase = 2.55
const frontArm = 1.22
const rearArm = wheelbase - frontArm
const gravity = 9.81
const wheelRpm = (gear, speed) => ratios[gear - 1] * 4.6 * speed * 28.25
const unit = (v) => clamp(v, 0, 1)

// Forces are divided by total vehicle mass (m/s²). Each axle owns a share
// of the normal load. Braking and propulsion compete for the same tyre
// contact patch as cornering. Keep transient state out of the render loop.
class Axle {
  constructor(stiffness, relaxationLength) {
    this.stiffness = stiffness
    this.relaxationLength = relaxationLength
    this.x = this.y = this.angle = this.lock = this.spin = this.rotation = 0
    this.absActive = this.tcActive = false
  }
  // Project each axle to the local road frame. The two tyre centres are
  // 1.74 m apart, with a 24 cm transition across each contact patch.
  contact(road, s, d, arm, angle, curvature) {
    const along = arm * Math.cos(angle)
    const station = s + along / clamp(1 - d * curvature, 0.65, 1.35)
    const centre = d + arm * Math.sin(angle) - 0.5 * curvature * (station - s) * along
    const half = 0.87 * Math.abs(Math.cos(angle - curvature * (station - s)))
    const edge = road.crossAt(station)
    const left = unit((half - centre - edge.left + 0.12) / 0.24)
    const right = unit((half + centre - edge.right + 0.12) / 0.24)
    this.shoulder = (left + right) / 2
    this.surface = road.surfaceAt(station)
  }
  roll(turn) {
    this.rotation += turn * (1 - this.lock) * (1 + this.spin * 0.15)
  }
  solve(dt, speed, capacity, angle, demand, hand, settings) {
    this.capacity = capacity
    // The contact patch builds lateral force over distance. The rear takes
    // longer to settle after a direction change (important for a flick).
    this.angle = blend(this.angle, angle, unit((dt * Math.max(4, speed)) / this.relaxationLength))
    const slip = Math.tanh(this.stiffness * this.angle)
    let request = demand / capacity
    // Preserve some steering authority under intervention. The mechanical
    // handbrake acts on the rear after ABS and disconnects rear drive.
    const target = 0.975 - 0.28 * slip ** 2
    this.absActive = (settings.abs ?? true) && speed > 1 && request < -target
    this.tcActive = (settings.tc ?? true) && request > target
    if (this.absActive) request = -target
    if (this.tcActive) request = target
    request -= hand / capacity

    // Excess longitudinal demand develops into lock or wheelspin. Sliding
    // tyres lose peak friction and much of their lateral authority. Relax
    // the loss over time so a brake release doesn't snap the tail in line.
    const lock = unit((-request - 1) * 3) * unit(speed / 2)
    const spin = unit((request - 1) * 2.5)
    this.lock = blend(this.lock, lock, dt * (lock > this.lock ? 26 : 13))
    this.spin = blend(this.spin, spin, dt * 13)
    // In full lock the contact force points against travel regardless of
    // steering. Resolve that vector in the same wheel axes as rolling grip.
    const slide = Math.max(this.lock, this.spin)
    const peakLoss = unit((Math.abs(this.angle) - 0.16) * 4)
    const cornering = slip * (1 - 0.9 * this.spin) * (1 - 0.2 * peakLoss)
    const x = blend(clamp(request, -1, 1), -Math.cos(angle), this.lock)
    const y = blend(cornering, Math.sin(angle), this.lock)
    const scale = (capacity * (1 - 0.22 * slide)) / Math.max(1, Math.hypot(x, y))
    this.x = x * scale
    this.y = y * scale
  }
}

// Reduced two-axle model. Frenet coordinates follow the route through
// switchbacks without jumping to a close but unrelated segment.
export class Drive {
  constructor(road, model = 0) {
    this.road = road
    this.model = model
    this.reset()
  }
  reset(s = 0) {
    Object.assign(this, {
      s,
      d: 0,
      heading: this.road.at(s).h,
      u: 0,
      v: 0,
      yaw: 0,
      steer: 0,
      guidance: 0,
      gear: 1,
      reverse: false,
      rpm: 1200,
      shift: 0,
      ax: 0,
      ay: 0,
      roll: 0,
      pitch: 0,
      impact: 0,
      contactSide: 0,
      contactEvent: false,
      contactKind: null,
      charged: false,
      shoulder: 0,
      releaseTime: 0,
      shiftRejected: false,
      spin: 0,
      off: false,
      front: new Axle(9, 0.45),
      rear: new Axle(10.8, 0.7),
      frontLoad: rearArm / wheelbase,
      slip: 0,
      lock: 0,
      spinSlip: 0,
      absActive: false,
      tcActive: false,
    })
  }
  gearbox(shift, dt, speed, gas, manual) {
    this.shiftRejected = Boolean(manual && shift)
    this.shift = Math.max(0, this.shift - dt)
    if (!this.reverse && !this.shift) {
      const change = manual ? Math.sign(shift || 0) : this.rpm > 7350 ? 1 : this.rpm < 3540 ? -1 : 0
      const next = this.gear + change
      if (change && next >= 1 && next <= ratios.length && (change > 0 || wheelRpm(next, speed) < 7900)) {
        this.shiftRejected = false
        this.gear = next
        this.shift = change > 0 ? 0.12 : 0.08
      }
    }
    const rpm = wheelRpm(this.gear, speed)
    const target = Math.max(1200 + gas * 1400, rpm * (1 + this.spinSlip * 0.15))
    this.rpm = clamp(blend(this.rpm, target, dt * 18), 1150, 8100)
    // Limit both wheel torque (gear-dependent) and power. An early manual
    // upshift costs acceleration. Holding a gear reaches the rev limiter.
    // Arctic softens low-gear drive (m/s²) at the same peak engine power.
    const { mass, driveLimit = 9.2 } = cars[this.model]
    const torque = this.reverse ? 5.3 : Math.min(driveLimit, 3.65 * ratios[this.gear - 1])
    const power = 211000 / (mass * Math.max(speed, 1))
    return gas * (this.shift > 0 ? 0.18 : 1) * Math.min(torque, power) * unit((8000 - rpm) / 300)
  }
  steering(side, hand, speed, dt, assist, counter) {
    const limit = 0.545 / (1 + 0.0038 * speed * speed)
    let angle = side * limit
    if (this.u > 2 && !this.reverse) {
      // Give deliberate slides and driver corrections priority over the
      // racing line. Countersteer support follows rear slip, not road shape.
      const drift = unit((Math.abs(this.rear.angle) - 0.055) * 10)
      const weight = assist === 'strong' ? 1 : assist === 'light' ? 0.5 : 0
      if (weight && hand < 1 && drift < 1) {
        const ahead = this.road.at(this.s + speed * 0.52 + 3)
        const guide = wrap(ahead.h - this.heading) * 0.34 - this.d * 0.023
        const fade = (1 - drift) * (1 - hand) * (1 - Math.abs(side))
        // Never turn against intentional opposite lock.
        if (side * this.rear.angle >= 0 || guide * side >= 0) {
          angle += clamp(guide, -limit * 0.46, limit * 0.46) * weight * fade
        }
      }
      if (counter && drift && side * this.rear.angle <= 0) {
        angle -= clamp(this.rear.angle * 0.65, -0.16, 0.16) * drift * (1 - hand) * (1 - Math.abs(side))
      }
    }
    angle = clamp(angle, -0.55, 0.55)
    this.guidance = angle - side * limit
    const rate = angle * this.steer < 0 ? 3.4 : 2.55
    this.steer += clamp(angle - this.steer, -dt * rate, dt * rate)
  }
  // Reflect only the outward component. A glancing rub keeps tangential
  // momentum and yaw, but cannot act as free steering along the rail.
  collide(wall, freeRoll) {
    const side = Math.sign(this.d)
    this.contactEvent = false
    if (this.contactSide !== side || Math.abs(this.d) < wall - 0.18) {
      this.contactSide = 0
      this.charged = false
    }
    if (Math.abs(this.d) <= wall) return
    // A narrowing shoulder can meet a straight-running car. Use the local
    // wall tangent, including the taper, for normal speed and restitution.
    const p = this.road.at(this.s)
    const change = this.road.limitAt(this.s + 0.1, side) - this.road.limitAt(this.s - 0.1, side)
    const taper = Math.atan2(side * change, 0.2 * clamp(1 - this.d * p.curvature, 0.65, 1.35))
    const delta = this.heading - p.h - taper
    const sin = Math.sin(delta),
      cos = Math.cos(delta)
    const normal = side * (this.u * sin + this.v * cos)
    const strike = Math.max(0, normal)
    const tangent = (this.u * cos - this.v * sin) * clamp(1 - strike * 0.026, 0.28, 0.998)
    const rebound = side * Math.min(normal, -strike * 0.1)
    this.contactSide = side
    this.contactKind = this.road.boundaries?.at(this.s, side) ?? 'limit'
    this.d = side * (wall - 0.005)
    this.u = clamp(tangent * cos + rebound * sin, -9, 57)
    if (!freeRoll) this.u = this.reverse ? clamp(this.u, -9, 0) : Math.max(0, this.u)
    this.v = clamp(-tangent * sin + rebound * cos, -10, 10)
    this.yaw *= clamp(1 - strike * 0.075, 0.2, 1)
    this.impact = Math.max(this.impact, unit(strike / 8))
    if (strike > 0.4 && !this.charged) {
      this.contactEvent = true
      this.charged = true
    }
  }
  step(input, dt, settings = {}) {
    const { road, front, rear } = this,
      p = road.at(this.s),
      delta = wrap(this.heading - p.h)
    const gas = unit(input.gas || 0),
      brake = unit(input.brake || 0),
      hand = unit(input.hand || 0)
    // Shift and reverse are discrete requests, consumed for one step only.
    if (input.reverse && Math.hypot(this.u, this.v) < 0.5 && gas === 0) {
      this.reverse = !this.reverse
      this.gear = 1
      this.shift = 0
      this.u = this.v = this.yaw = 0
    }
    const speed = Math.abs(this.u)
    const v2 = settings.handlingV2
    const freeRoll =
      v2 && settings.manual && settings.assist === 'off' && !settings.counter && !settings.abs && !settings.tc
    const gearDirection = this.reverse ? -1 : 1
    const direction = freeRoll && speed > 0 ? Math.sign(this.u) : gearDirection
    const drive =
      this.gearbox(input.reverse ? 0 : input.shift, dt, speed, gas, settings.manual) * gearDirection * direction
    const assist = settings === true ? 'strong' : settings.assist
    this.steering(clamp(input.side || 0, -1, 1), hand, speed, dt, assist, settings.counter)

    // Braking loads the front axle. Lagged contact acceleration models
    // pitch, and the extra load on the outside tyres reduces total grip.
    if (v2) {
      front.contact(road, this.s, this.d, frontArm, delta, p.curvature)
      rear.contact(road, this.s, this.d, -rearArm, delta, p.curvature)
      this.shoulder = (front.shoulder + rear.shoulder) / 2
    } else {
      front.surface = rear.surface = p.surface
      front.shoulder = rear.shoulder = this.shoulder = +this.off
    }
    const frontGrip = materials[front.surface].grip[this.model] * (1 - 0.28 * front.shoulder)
    const rearGrip = materials[rear.surface].grip[this.model] * (1 - 0.28 * rear.shoulder)
    const bankAngle = Math.atan(p.bank)
    // Preserve the original order of operations for legacy replays.
    const load = 1 - 0.06 * unit((this.ay / gravity) ** 2)
    const cosSlope = Math.cos(p.slope)
    const cosBank = Math.cos(bankAngle)
    const capacity = frontGrip * gravity * cosSlope * cosBank * load
    const rearCapacity = rearGrip * gravity * cosSlope * cosBank * load
    this.frontLoad = rearArm / wheelbase - clamp(this.ax * 0.017, -0.17, 0.17)
    const rolling = Math.max(4, speed)
    const frontAngle = (this.u / rolling) * this.steer - Math.atan2(this.v + frontArm * this.yaw, rolling)
    const rearAngle = -Math.atan2(this.v - rearArm * this.yaw, rolling)
    // Rear-biased AWD and front-biased service brakes. Overlapping pedals
    // can brake the front and drive the rear even with zero net thrust.
    const engine = (1 - gas) * (1 - brake) * (0.4 + this.rpm / 10000) * unit(speed)
    const service = 13.2 * brake
    const frontDrive = cars[this.model].frontDrive ?? 0.39
    const frontDemand = drive * frontDrive - (service * 0.66 + engine * 0.5)
    const rearDemand = drive * (1 - frontDrive) * (1 - hand) - (service * 0.34 + engine * 0.5)
    front.solve(dt, speed, capacity * this.frontLoad, frontAngle, frontDemand, 0, settings)
    rear.solve(dt, speed, rearCapacity * (1 - this.frontLoad), rearAngle, rearDemand, 6.6 * hand, settings)
    this.absActive = front.absActive || rear.absActive
    this.tcActive = front.tcActive || rear.tcActive
    this.lock = Math.max(front.lock, rear.lock)
    this.spinSlip = Math.max(front.spin, rear.spin)
    this.slip = unit(Math.max(Math.abs(front.angle), Math.abs(rear.angle)) / 0.23) * unit((speed - 2) / 5)

    // Rotate the steered axle forces into body coordinates. The slope
    // accelerates the chassis but does not itself cause pitch transfer.
    const sin = Math.sin(this.steer)
    const cos = Math.cos(this.steer)
    const lateral = front.y * cos + direction * front.x * sin
    const longitudinal = direction * (front.x * cos + rear.x)
    const resistance = this.u * (0.017 + speed * 0.00045 + 0.32 * this.shoulder)
    const across = -gravity * Math.sin(bankAngle)
    const grade = gravity * Math.sin(p.slope) * Math.cos(delta)
    const bank = across * Math.sin(delta)
    const a = longitudinal - resistance - grade + bank
    // At walking pace, relax towards rolling geometry.
    // Blend the body-frame rotation terms with the lateral forces so an
    // imposed kinematic turn cannot feed energy into forward motion.
    let kinematic = (this.u * Math.tan(this.steer)) / wheelbase
    // Reverse stays near the low-speed blend: a long backing manoeuvre
    // otherwise winds up the tail in this axle model without a steering rack.
    const dynamic = v2 && this.u < 0 ? 0.35 * unit((speed - 3) / 5) : unit((this.u - 3) / 5)
    let yawLimit = 1.65
    if (v2 && (dynamic < 1 || this.u < 0)) {
      const reserve =
        Math.sqrt(Math.max(0, front.capacity ** 2 - front.x ** 2)) +
        Math.sqrt(Math.max(0, rear.capacity ** 2 - rear.x ** 2))
      const rollingLimit = reserve / Math.max(0.5, speed)
      kinematic = clamp(kinematic, -rollingLimit, rollingLimit)
      if (this.u < 0) yawLimit = Math.min(yawLimit, (front.capacity + rear.capacity) / Math.max(0.5, speed))
    }
    const settle = (1 - dynamic) * dt * 18
    const yawRate = (frontArm * lateral - rearArm * rear.y) / 1.52 - this.yaw * 0.38
    const fy = lateral + rear.y + across * Math.cos(delta)
    const next = this.u + (a + dynamic * (this.yaw * this.v - front.y * sin)) * dt
    const side = this.v + (fy - this.yaw * this.u) * dt * dynamic
    this.yaw = blend(clamp(this.yaw + yawRate * dt * dynamic, -yawLimit, yawLimit), kinematic, settle)
    this.v = blend(clamp(side, -10, 10), kinematic * rearArm, settle)
    if (freeRoll) {
      // In unassisted manual, release the hill hold after lifting the brake.
      // Brake force cannot drive through zero, even with overlapping throttle.
      this.releaseTime = brake || hand || gas ? 0 : Math.min(0.4, this.releaseTime + dt)
      this.u = clamp(next, -9, this.reverse ? 9 : 57)
      const held = speed < 0.055 && (this.releaseTime < 0.4 || Math.abs(bank - grade) < 0.02)
      if ((!gas && held) || ((brake || hand) && this.u * direction < 0)) this.u = 0
    } else {
      this.u = this.reverse ? clamp(next, -9, 0) : clamp(next, 0, 57)
      if (!gas && speed < 0.055) this.u = 0
    }
    if (!this.u) this.yaw = this.v = 0
    this.ax = blend(this.ax, this.u ? longitudinal - dynamic * front.y * sin : 0, dt * 8)
    this.ay = blend(this.ay, this.u ? fy : 0, dt * 8)
    this.pitch = 0.004 * this.ax
    this.roll = 0.006 * this.ay
    this.heading += this.yaw * dt
    const along = this.u * Math.cos(delta) - this.v * Math.sin(delta)
    this.s = clamp(this.s + (dt * along) / clamp(1 - this.d * p.curvature, 0.65, 1.35), 0, road.length)
    this.d += dt * (this.u * Math.sin(delta) + this.v * Math.cos(delta))
    this.impact = Math.max(0, this.impact - dt * 3)
    this.off = v2 ? this.shoulder > 0.125 : Math.abs(this.d) > road.widthAt(this.s, Math.sign(this.d)) - 0.87
    const wall = road.limitAt(this.s, Math.sign(this.d))
    if (v2) {
      this.collide(wall, freeRoll)
    } else if (Math.abs(this.d) > wall) {
      const side = Math.sign(this.d)
      const hit = Math.abs(this.u * Math.sin(delta) + this.v * Math.cos(delta))
      this.d = side * (wall - 0.04)
      this.u *= clamp(1 - hit * 0.034, 0.28, 0.995)
      this.heading -= clamp(delta, -0.32, 0.32) * 0.68
      this.v = -side * hit * 0.12
      this.yaw *= 0.2
      this.impact = clamp(hit / 8, 0, 1)
    }
    if (!this.s && along < 0) this.u = 0
    const turn = (this.u * dt) / 0.338
    this.spin += turn
    front.roll(turn)
    rear.roll(turn)
  }
}
