import { clamp, wrap } from '../src/drive.js'

// This driver sees a short stretch of road ahead and updates at 20 Hz. It
// can steer, use pedals and request a shift, but cannot set position or speed.
export function driver(car) {
  const { road, s, d, heading, u } = car
  const here = road.point(s, d)
  const goal = road.at(s + Math.max(5, u * 0.63))
  const error = wrap(Math.atan2(goal.x - here.x, here.z - goal.z) - heading)
  const side = clamp(error * (1.55 + u * 0.02), -1, 1)

  // Budget 3.5 m/s² for cornering and 4 m/s² for braking before a turn.
  let target = 27
  for (let ahead = 0; ahead < Math.max(14, (u * u) / 12); ahead += 4) {
    const a = road.at(s + ahead),
      b = road.at(s + ahead + 10)
    const curvature = Math.abs(wrap(b.h - a.h)) / 10
    const limit = Math.sqrt(3.5 / Math.max(0.001, curvature) + 8 * Math.max(0, ahead - 2))
    target = Math.min(target, limit)
  }
  return { side, gas: u < target, brake: u > target + 0.8, hand: false }
}
