import { clamp, wrap } from '../src/drive.js'
import { materials } from '../src/materials.js'

// This driver sees a short stretch of road ahead and updates at 20 Hz. It
// can steer, use pedals and request a shift, but cannot set position or speed.
export function driver(car) {
  const { road, s, d, heading, u } = car
  const here = road.point(s, d)
  const goal = road.at(s + Math.max(5, u * 0.63))
  const error = wrap(Math.atan2(goal.x - here.x, here.z - goal.z) - heading)
  const side = clamp(error * (1.55 + u * 0.02), -1, 1)

  // Brake earlier in winter and use partial pedals for the selected tyres.
  // Leave a margin for turning on ice even when approaching on snow.
  const winter = here.surface === 'snow' || here.surface === 'ice'
  const cornering = winter ? 2.4 : 3.5
  const braking = winter ? 2.4 : 4
  const grip = materials[here.surface].grip[car.model]
  let target = 27
  for (let ahead = 0; ahead < Math.max(14, (u * u) / (3 * braking)); ahead += 4) {
    const a = road.at(s + ahead),
      b = road.at(s + ahead + 10)
    const curvature = Math.abs(wrap(b.h - a.h)) / 10
    const limit = Math.sqrt(cornering / Math.max(0.001, curvature) + 2 * braking * Math.max(0, ahead - 2))
    target = Math.min(target, limit)
  }
  const gas = winter ? 0.8 * grip : 1
  const brake = winter ? 0.45 * grip : 1
  return { side, gas: u < target ? gas : 0, brake: u > target + 0.8 ? brake : 0, hand: false }
}
