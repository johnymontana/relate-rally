import { CatmullRomCurve3, Vector3 } from 'three'
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
export const blend = (a, b, f) => a + (b - a) * f
export const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x))

// Local tangent approximation. Use a floating origin to avoid losing the
// centimeter-scale road/suspension offsets in WebGL's float32 coordinates.
export function project(route) {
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
  return { points, lon, lat, alt, sx, sz }
}

// Arc-length table from the traversed Relate path. Render and dynamics
// access exactly the same centerline and grade.
export class Road {
  constructor(graph, surface) {
    this.length = graph.length
    this.surfaceSpans = graph.surfaceSpans?.length ? graph.surfaceSpans : [{ surface, end: 1 }]
    // Keep the shoulder and barrier geometry continuous across material changes.
    this.width = surface === 'asphalt' ? 3.6 : 3.25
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
      surface: this.surfaceAt(m),
      curvature: wrap(b.h - a.h) / (b.d - a.d || 1),
    }
  }
  point(s, d) {
    const p = this.at(s)
    p.x += Math.cos(p.h) * d
    p.z += Math.sin(p.h) * d
    return p
  }
}

const ratios = [3.4, 2.26, 1.71, 1.35, 1.1, 0.91]
const gripBySetup = {
  asphalt: [1.15, 1.07, 1.23],
  gravel: [0.78, 0.88, 0.71],
  dirt: [0.68, 0.79, 0.61],
}
// Reduced two-axle model. Longitudinal/lateral velocity in car coordinates,
// lateral forces bounded by tire load, and yaw about the center of mass.
// Frenet coordinates follow the route through switchbacks without jumping
// to a physically close but topologically unrelated segment.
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
      gear: 1,
      rpm: 1200,
      shift: 0,
      ax: 0,
      ay: 0,
      roll: 0,
      pitch: 0,
      impact: 0,
      spin: 0,
      off: false,
    })
  }
  step(input, dt, assist) {
    const { road } = this,
      p = road.at(this.s),
      delta = wrap(this.heading - p.h)
    const gas = +input.gas,
      brake = +input.brake,
      hand = +input.hand
    const speed = Math.abs(this.u),
      reverse = brake && !gas && this.u <= 0.1
    const mass = [1250, 1280, 1230][this.model]
    const grip = gripBySetup[p.surface][this.model]
    const mu = grip * (this.off ? 0.72 : 1)
    this.shift -= dt
    if (this.shift <= 0) {
      if (this.rpm > 7350 && this.gear < 6) {
        this.gear++
        this.shift = 0.12
      } else if (this.rpm < 3540 && this.gear > 1) {
        this.gear--
        this.shift = 0.08
      }
    }
    if (this.u < 0) this.gear = 1
    const ratio = ratios[this.gear - 1] * 4.6
    this.rpm = clamp(blend(this.rpm, Math.max(1200 + gas * 1400, speed * ratio * 28.25), dt * 18), 1150, 8100)
    const power =
      gas *
      (this.shift > 0 ? 0.18 : 1) *
      Math.min(8.9, 211000 / (mass * Math.max(speed, 1))) *
      (this.rpm > 7920 ? 0.5 : 1)
    const resistance = this.u * (0.017 + speed * 0.00045 + (this.off ? 0.32 : 0))
    const decel = hand * 5.2 + (!reverse && brake ? 11 : 0) + (gas || reverse ? 0 : 0.64)
    const traction = clamp(power - reverse * 5.3 - clamp(this.u / dt, -decel, decel), -mu * 10, mu * 9.3)
    const steerLimit = 0.545 / (1 + 0.0038 * speed * speed)
    const assistAngle =
      assist && speed > 2 && this.u > 0
        ? clamp(
            wrap(road.at(this.s + speed * 0.52 + 3).h - this.heading) * 0.34 - this.d * 0.023,
            -steerLimit * 0.46,
            steerLimit * 0.46,
          )
        : 0
    const steer = clamp(input.side * steerLimit + assistAngle, -0.55, 0.55)
    this.steer += clamp(steer - this.steer, -dt * 2.25, dt * 2.25)
    const slipFront = this.steer - Math.atan2(this.v + 1.22 * this.yaw, Math.max(4, speed))
    const slipBack = -Math.atan2(this.v - 1.33 * this.yaw, Math.max(4, speed))
    const transfer = clamp(this.ax * 0.016, -0.13, 0.13)
    const lateral = Math.sqrt(Math.max(0.19, (mu * 9.81) ** 2 - 0.72 * traction ** 2))
    const front = lateral * (0.522 - transfer) * Math.tanh(9 * slipFront)
    const rear = lateral * (0.478 + transfer) * (hand ? 0.3 : 1) * Math.tanh(10.8 * slipBack)
    const a = traction - resistance - 9.81 * Math.sin(p.slope) * Math.cos(delta)
    const fy = front + rear
    const kinematic = (this.u * Math.tan(this.steer)) / 2.55
    const f = clamp((this.u - 4) / 5, 0, 1)
    this.yaw = blend(
      kinematic,
      clamp(this.yaw + dt * ((1.22 * front - 1.33 * rear) / 1.52 - this.yaw * 0.36), -1.65, 1.65),
      f,
    )
    this.v = blend(kinematic * 1.25, clamp(this.v + (fy - this.yaw * this.u) * dt, -10, 10), f)
    this.u = clamp(this.u + (a + this.yaw * this.v) * dt, -9, 57)
    if (!gas && !brake && speed < 0.055) this.u = 0
    this.ax = blend(this.ax, a, dt * 8)
    this.ay = blend(this.ay, fy, dt * 8)
    this.pitch = 0.004 * this.ax
    this.roll = 0.006 * this.ay
    this.heading += this.yaw * dt
    const along = this.u * Math.cos(delta) - this.v * Math.sin(delta)
    this.s = clamp(this.s + (dt * along) / clamp(1 - this.d * p.curvature, 0.65, 1.35), 0, road.length)
    this.d += dt * (this.u * Math.sin(delta) + this.v * Math.cos(delta))
    this.impact = Math.max(0, this.impact - dt * 3)
    this.off = Math.abs(this.d) > road.width - 0.87
    const wall = road.width - 0.32
    if (Math.abs(this.d) > wall) {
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
    this.spin += (this.u * dt) / 0.338
  }
}
