import { openRaster } from '@johnymontana/spatially-relate/raster'
import { measure } from '../graph/course.js'
import { rings } from './buildings.js'
import { coverSample } from './cover.js'

const degrees = 180 / Math.PI
const distance = ([x, y], [a, b]) => Math.hypot(x - a, y - b)
const angle = (a, b) => Math.atan2(a[0] - b[0], a[1] - b[1])
const separation = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * degrees

// The worker has the height grid but not a quality-dependent scene. Reserve
// measured crowns conservatively. A missing sample cannot prove clear air.
function canopy(geo, pack, ground, eye, to) {
  if (!pack?.heights?.length) return false
  const n = Math.ceil(distance(eye, to) / 2)
  for (let i = 1; i < n; i++) {
    const x = eye[0] + ((to[0] - eye[0]) * i) / n,
      y = eye[1] + ((to[1] - eye[1]) * i) / n
    const sample = coverSample(pack, geo.lon + x / geo.sx, geo.lat + y / geo.sz)
    if (
      sample.kind === 'forest' &&
      sample.h &&
      ground([x, y]) + sample.h >= eye[2] + ((to[2] - eye[2]) * i) / n
    )
      return true
  }
  return false
}

// Test two surface points per face. A single visible corner is too small
// to treat as a recognizable building. Ignore rear-facing walls.
function facade(ring, base, height) {
  const area = ring.reduce((sum, [x, y], i) => {
    const [a, b] = ring[(i + 1) % ring.length]
    return sum + x * b - y * a
  }, 0)
  const rays = []
  for (let i = 0; i < ring.length && i < 12; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length]
    if (distance(a, b) < 1) continue
    const dx = b[0] - a[0],
      dy = b[1] - a[1]
    for (const t of [0.2, 0.8]) {
      const point = [a[0] + t * dx, a[1] + t * dy, base + height * 0.55]
      rays.push({
        id: 'wall/' + i + '/' + t,
        point,
        faces: ([x, y]) => area * (dx * (y - a[1]) - dy * (x - a[0])) < 0,
      })
    }
  }
  return rays
}

function classify(rows, eye, geo, pack, ground, valley) {
  const clear = []
  let reason, blocker
  for (const { probe, state, reason: why, blocker: id } of rows) {
    if (!probe) continue
    const p = probe.point
    if (valley ? distance(eye, p) < 80 || eye[2] - p[2] < 8 : !probe.faces(eye) || distance(eye, p) > 100)
      continue
    if (state === 'outOfView') continue
    if (state !== 'visible') {
      reason = why
      blocker = id
    } else if (canopy(geo, pack, ground, eye, p)) {
      reason = 'canopy'
      blocker = 'canopy'
    } else clear.push(angle(p, eye))
  }
  const wide = clear.some((a, i) => clear.slice(i + 1).some((b) => separation(a, b) >= (valley ? 18 : 2)))
  if (wide) return { state: 'visible', reason: valley ? 'openSector' : 'facade' }
  if (clear.length) return { state: 'unknown', reason: 'angularSize' }
  if (!reason) return null
  return { state: ['terrain', 'obstacle'].includes(reason) ? 'blocked' : 'unknown', reason, blocker }
}

// Collect runs on a single traversal. A gap, changed blocker or out-of-view
// sample breaks the run, even if the next sample returns to the same point.
function runs(observers, states, direction, length, feature, method) {
  const result = []
  let run,
    occurrence = 0
  function finish() {
    if (!run || run.last - run.first < 5) return
    const a = run.first / length,
      b = run.last / length
    result.push({
      ...feature,
      method,
      direction,
      evidence: 'model',
      occurrence: occurrence++,
      start: direction === 1 ? a : 1 - b,
      end: direction === 1 ? b : 1 - a,
      ...run.value,
    })
  }
  for (const [i, { stationM }] of observers.entries()) {
    const v = states[i]
    if (
      !v ||
      !run ||
      stationM - run.last > 5 ||
      v.state !== run.value.state ||
      v.reason !== run.value.reason ||
      v.blocker !== run.value.blocker
    ) {
      finish()
      run = v ? { first: stationM, last: stationM, value: v } : null
    } else run.last = stationM
  }
  finish()
  return result
}

export async function evaluateViews(geo, buildings, grid, rasterWasm, pack) {
  const { data, x, y, source, target } = grid
  const frame = 'rally',
    datum = 'local-ground'
  const raster = await openRaster(
    {
      frame,
      datum,
      source,
      layer: 'DEM',
      kind: 'ground',
      pixel: 'center',
      units: 'm',
      affine: [2, 0, x - 128, 0, -2, y + 128],
      width: 129,
      height: 129,
    },
    { data },
    { rasterWasm },
  )
  const ground = ([a, b]) => {
    const col = 64 + Math.round((a - x) / 2),
      row = 64 - Math.round((b - y) / 2)
    return col >= 0 && col <= 128 && row >= 0 && row <= 128 ? data[row * 129 + col] : NaN
  }
  let walls = []
  const obstacles = []
  for (const b of [...buildings, ...(pack?.coverZones ?? []).filter((z) => z.kind === 'wall')]) {
    const polygon = rings(b).map((r) =>
      r.map(([lon, lat]) => [(lon - geo.lon) * geo.sx, (lat - geo.lat) * geo.sz]),
    )
    const ring = polygon[0]
    const baseM = Math.min(...ring.map(ground))
    if (!Number.isFinite(baseM)) continue
    const height = Math.max(b.height ?? 2, ...(b.faces ?? []).map((f) => f.height ?? 0))
    if (b.id === target) walls = facade(ring, baseM, height)
    obstacles.push({
      id: b.id,
      owner: b.id,
      geom:
        'POLYGON((' + polygon.map((r) => [...r, r[0]].map((p) => p.join(' ')).join(',')).join('),(') + '))',
      baseM,
      topM: baseM + height,
      certain: false,
    })
  }
  // The local sector test is independent of business or building coverage.
  const sector = []
  for (let i = 0; i < 16; i++) {
    const p = [x + 116 * Math.sin((i * Math.PI) / 8), y + 116 * Math.cos((i * Math.PI) / 8)]
    const h = ground(p)
    if (Number.isFinite(h)) sector.push({ id: 'horizon/' + i, point: [...p, h + 2] })
  }
  const samples = measure(geo.points),
    length = samples.at(-1).meters
  const views = [],
    outlooks = []
  const method = pack?.heights?.length
    ? 'DEM, footprints and canopy'
    : obstacles.length
      ? 'DEM and footprints'
      : 'DEM only'
  for (const direction of [1, -1]) {
    const observers = []
    for (let i = 1; i < samples.length - 1; i++) {
      const p = samples[i],
        a = samples[i - direction],
        b = samples[i + direction]
      if (Math.hypot(p.x - x, p.z + y) > 120) continue
      observers.push({
        stationM: direction === 1 ? p.meters : length - p.meters,
        deck: [p.x, -p.z, p.y + geo.alt],
        eyeHeightM: 1.45,
        rangeM: 200,
        // Horizontal field for the fixed 16:9 review camera at 56 degrees vertical.
        fovDeg: 2 * Math.atan((Math.tan(28 / degrees) * 16) / 9) * degrees,
        headingDeg: (360 + Math.atan2(b.x - a.x, a.z - b.z) * degrees) % 360,
      })
    }
    if (!observers.length || observers.length > 512) continue
    if (direction < 0) observers.reverse()
    for (const probes of [walls, sector]) {
      if (!probes.length) continue
      const valley = probes === sector
      const result = await raster.visibility({
        frame,
        datum,
        observers,
        obstacles: valley ? obstacles : obstacles.filter((o) => o.id !== target),
        completeObstacles: false,
        toleranceM: 0.1,
        maxGapM: 5,
        targets: probes.map((p) => ({ id: p.id, points: [p.point] })),
        maxRays: observers.length * probes.length,
      })
      if (!result.complete || result.rows.length !== observers.length * probes.length) continue
      // 0.4.0 may change the last bit of stationM at the WASM boundary.
      // Join within a micrometre bin and reject ambiguous bins. Preserve
      // original station values on the driving axis.
      const key = (m) => Math.round(m * 1e6)
      const byStation = new Map(observers.map((o) => [key(o.stationM), []]))
      if (byStation.size !== observers.length) continue
      const byId = new Map(probes.map((p) => [p.id, p]))
      for (const row of result.rows)
        byStation.get(key(row.stationM))?.push({ ...row, probe: byId.get(row.target) })
      const states = observers.map(({ stationM, deck: [a, b, h], eyeHeightM }) =>
        classify(byStation.get(key(stationM)), [a, b, h + eyeHeightM], geo, pack, ground, valley),
      )
      const windows = runs(
        observers,
        states,
        direction,
        length,
        valley ? { id: 'valley' } : { building: target },
        method,
      )
      if (valley) outlooks.push(...windows.filter((w) => w.state === 'visible'))
      else views.push(...windows)
    }
  }
  return { views, outlooks }
}
