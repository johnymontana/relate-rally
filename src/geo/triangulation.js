// Offline, rectified pinhole cameras in a common right-handed metric frame.
// +X right, +Y up, -Z forward. Image coordinates increase downwards.
import { Vector3, Matrix3 } from 'three'

const vector = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite)
function optics(c) {
  if (!vector(c?.eye) || !vector(c?.look) || ![c.f, c.cx, c.cy].every((x) => Number.isFinite(x) && x > 0))
    return null
  const eye = new Vector3(...c.eye)
  const axis = new Vector3(...c.look).sub(eye).normalize()
  const right = axis
    .clone()
    .cross(new Vector3(0, 1, 0))
    .normalize()
  if (right.lengthSq() < 0.99) return null
  const up = right.clone().cross(axis)
  return { eye, axis, right, up }
}

export function pixel(c, point) {
  const frame = optics(c)
  if (!frame || !vector(point)) return null
  const { eye, axis, right, up } = frame
  const ray = new Vector3(...point).sub(eye)
  const depth = ray.dot(axis)
  if (depth <= 0) return null
  return [c.cx + (c.f * ray.dot(right)) / depth, c.cy - (c.f * ray.dot(up)) / depth]
}

export function triangulate(picks) {
  if (!Array.isArray(picks) || picks.length < 2 || picks.length > 32) return null
  const normal = new Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0)
  const rhs = new Vector3()
  const rays = []
  let parallax = 0
  for (const pick of picks) {
    const c = pick?.camera
    const frame = optics(c)
    if (
      !frame ||
      c.controlled !== true ||
      !Array.isArray(pick.uv) ||
      pick.uv.length !== 2 ||
      !pick.uv.every(Number.isFinite)
    )
      return null
    const [u, v] = pick.uv
    if (u < 0 || v < 0 || u >= 2 * c.cx || v >= 2 * c.cy) return null
    const { eye, axis, right, up } = frame
    const ray = axis
      .addScaledVector(right, (u - c.cx) / c.f)
      .addScaledVector(up, (c.cy - v) / c.f)
      .normalize()
    for (const r of rays) {
      if (eye.distanceTo(r.eye) < 0.5) return null
      parallax = Math.max(parallax, (Math.acos(Math.min(1, Math.abs(ray.dot(r.ray)))) * 180) / Math.PI)
    }
    rays.push({ eye, ray })
    // Solve sum(I-ddᵀ) X = sum((I-ddᵀ) C) over the calibrated rays.
    const { x, y, z } = ray
    const a = new Matrix3().set(
      1 - x * x,
      -x * y,
      -x * z,
      -x * y,
      1 - y * y,
      -y * z,
      -x * z,
      -y * z,
      1 - z * z,
    )
    for (let k = 0; k < 9; k++) normal.elements[k] += a.elements[k]
    rhs.add(eye.clone().applyMatrix3(a))
  }
  if (parallax < 5 || normal.determinant() < 1e-8) return null
  const point = rhs.applyMatrix3(normal.invert()).toArray()
  if (!vector(point)) return null
  let errorPx = 0
  for (const { camera, uv } of picks) {
    const test = pixel(camera, point)
    if (!test) return null
    errorPx = Math.max(errorPx, Math.hypot(test[0] - uv[0], test[1] - uv[1]))
  }
  return errorPx <= 2 ? { point, errorPx, parallax } : null
}

// Select one visual by public key. Never alter the building used for contact,
// visibility or records. No approved real candidate is bundled.
export function selectVisual(buildings, candidate, enabled) {
  if (
    !enabled ||
    candidate?.available !== true ||
    candidate.withdrawn !== false ||
    candidate.surveyed !== true ||
    candidate.rightsCleared !== true ||
    candidate.reviewed !== true ||
    candidate.withinBudget !== true ||
    !candidate.model ||
    !candidate.id ||
    buildings.filter((b) => b.id === candidate.id).length !== 1
  )
    return buildings.map(() => null)
  return buildings.map((b) => (b.id === candidate.id ? candidate.model : null))
}
