// Keep map geometry separate from roadside safety estimates.
import { lineReference } from './encounters.js'

export function projectInfrastructure(store, geo, features) {
  const line = lineReference(geo)
  // World Z increases south. The projection API expects north-positive Y.
  const local = ([x, y]) => [(x - geo.lon) * geo.sx, (geo.lat - y) * geo.sz]
  const items = features
    .filter((f) => f.kind !== 'platter')
    .map(({ kind, id, osm, coordinates }) => {
      const point = ['pylon', 'aerialway_station'].includes(kind)
      return { id, osm, kind, points: (point ? [coordinates] : coordinates).map(local) }
    })
  const rows = store.project(
    { frame: 'rally', geometry: { type: 'LineString', coordinates: line.coordinates } },
    items.flatMap((f) => f.points.map(([x, z]) => ({ at: [x, -z] }))),
    120,
  )
  let next = 0
  for (const item of items) {
    item.locations = []
    for (let vertex = 0; vertex < item.points.length; vertex++) {
      const candidates = rows[next++].candidates.sort((a, b) => a.residualM - b.residualM || a.edge - b.edge)
      // Neighbouring edges often describe one visit. Keep equally plausible
      // alternatives near a second bend. Never average across the switchback.
      const nearby = new Map(
        candidates.filter((c) => c.residualM <= candidates[0].residualM + 2).map((c) => [c.edge, c]),
      )
      for (const c of candidates) {
        if (c.residualM > candidates[0].residualM + 2) break
        if (
          nearby.get(c.edge - 1)?.residualM < c.residualM ||
          nearby.get(c.edge + 1)?.residualM < c.residualM
        )
          continue
        const fraction = line.fraction(c.edge, c.edgeFraction)
        if (item.locations.some((v) => v.vertex === vertex && Math.abs(v.at - fraction) * line.length < 15))
          continue
        item.locations.push({ vertex, at: fraction, offset: c.offsetM, distance: c.residualM })
      }
    }
    item.ambiguous = new Set(item.locations.map((v) => v.vertex)).size < item.locations.length
  }
  // Exact line membership determines the model's orientation. Parallel
  // lifts are not duplicates. Do not infer missing links from proximity.
  const lines = features.filter((f) => f.kind === 'platter')
  for (const item of items.filter((f) => f.points.length === 1)) {
    const [x, z] = item.points[0]
    const directions = []
    for (const line of lines) {
      const path = line.coordinates.map(local)
      const i = path.findIndex(([a, b]) => x === a && z === b)
      if (i < 0) continue
      const a = path[Math.max(0, i - 1)],
        b = path[Math.min(path.length - 1, i + 1)]
      directions.push({ line: line.id, yaw: Math.atan2(b[0] - a[0], a[1] - b[1]) })
    }
    item.lines = directions.map((d) => d.line)
    if (directions.length === 1) item.yaw = directions[0].yaw
  }
  return items.filter((f) => f.locations.length)
}

export function reverseInfrastructure(items) {
  return items.map((f) => ({
    ...f,
    locations: f.locations.map((v) => ({ ...v, at: 1 - v.at, offset: -v.offset })),
  }))
}

// A source feature has one pose in world space. Test the entire footprint
// against both levels, gates and entrances before reserving any of it.
export function placeInfrastructure(items, road, mask) {
  const occupied = []
  return items.map((item) => {
    const radius = item.kind === 'pylon' ? 1.65 : item.kind === 'aerialway_station' ? 3.7 : 0.45
    const pts = item.points.map(([x, z]) => ({ x, z }))
    const held = (reason) => ({ ...item, reason })
    if (pts.length === 1 && !Number.isFinite(item.yaw)) return held('uncertain alignment')
    for (const [i, a] of pts.entries()) {
      const b = pts[i + 1] ?? a
      for (const m of [0, 10, road.length - 10, road.length]) {
        const gate = road.at(m)
        if (Math.hypot(gate.x - a.x, gate.z - a.z) < radius + Math.max(gate.left, gate.right) + 6)
          return held('stage gate')
      }
      const obstacle = mask.hit(a, radius + 1.8, b, null)
      if (obstacle) return held('clearance · ' + obstacle.kind)
    }
    if (pts.length === 1) {
      if (occupied.some((b) => Math.hypot(b.x - pts[0].x, b.z - pts[0].z) < radius + b.radius))
        return held('overlapping footprints')
      occupied.push({ ...pts[0], radius })
    }
    return { ...item, radius }
  })
}

export function validInfrastructure(items) {
  return (
    Array.isArray(items) &&
    items.length <= 25 &&
    new Set(items.map((f) => f.id)).size === items.length &&
    items.every(
      (f) =>
        typeof f.id === 'string' &&
        f.id &&
        typeof f.osm === 'string' &&
        ['pylon', 'aerialway_station', 'retaining_wall', 'guard_rail'].includes(f.kind) &&
        Array.isArray(f.points) &&
        f.points.length > 0 &&
        f.points.length <= 256 &&
        f.points.every((p) => p.length === 2 && p.every((x) => Number.isFinite(x) && Math.abs(x) < 24000)) &&
        (f.reason
          ? typeof f.reason === 'string'
          : Number.isFinite(f.radius) &&
            f.radius > 0 &&
            f.radius <= 4 &&
            (f.points.length > 1 || Number.isFinite(f.yaw))) &&
        Array.isArray(f.locations) &&
        f.locations.length > 0 &&
        f.locations.length <= 2048 &&
        f.locations.every(
          (v) =>
            Number.isFinite(v.at) &&
            v.at >= 0 &&
            v.at <= 1 &&
            Number.isFinite(v.offset) &&
            Number.isFinite(v.distance) &&
            Number.isInteger(v.vertex) &&
            v.vertex >= 0 &&
            v.vertex < f.points.length,
        ),
    )
  )
}

export function nearbyInfrastructure(items, m, length, format = (d) => Math.round(d) + ' m') {
  return items.flatMap((f) => {
    const closest = f.locations.toSorted(
      (a, b) => Math.abs(a.at * length - m) - Math.abs(b.at * length - m),
    )[0]
    if (Math.abs(closest.at * length - m) > 32) return []
    const name = f.kind === 'aerialway_station' ? 'lift station' : f.kind.replaceAll('_', ' ')
    const side = closest.offset > 0 ? 'left' : closest.offset < 0 ? 'right' : 'on line'
    return [
      name +
        ' · ' +
        format(closest.distance) +
        ' ' +
        side +
        (f.ambiguous ? ' · multiple possible sections' : '') +
        (f.reason ? ' · held for review · ' + f.reason : ''),
    ]
  })
}
