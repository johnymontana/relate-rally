import { rings } from './buildings.js'
import { openRaster } from '@johnymontana/spatially-relate/raster'
import { measure } from '../graph/course.js'

// A partial obstacle model may suggest where to look. It never authorizes a
// confirmed VISIBLE_FROM edge or a race call.
export async function modelViews(geo, buildings, grid, rasterWasm) {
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
  const obstacles = []
  for (const b of buildings) {
    if (b.id === target) continue
    const polygon = rings(b).map((r) =>
      r.map(([lon, lat]) => [(lon - geo.lon) * geo.sx, (lat - geo.lat) * geo.sz]),
    )
    const ring = polygon[0]
    const [i, j] = ring[0]
    const col = 64 + Math.round((i - x) / 2),
      row = 64 - Math.round((j - y) / 2)
    if (col < 0 || row < 0 || col > 128 || row > 128) continue
    const baseM = data[row * 129 + col]
    obstacles.push({
      id: b.id,
      geom:
        'POLYGON((' + polygon.map((r) => [...r, r[0]].map((p) => p.join(' ')).join(',')).join('),(') + '))',
      baseM,
      topM: baseM + Math.max(b.height, ...(b.faces ?? []).map((f) => f.height ?? 0)),
      certain: false,
    })
  }
  const samples = measure(geo.points)
  const length = samples.at(-1).meters
  const windows = []
  for (const direction of [1, -1]) {
    const observers = []
    for (let i = 1; i < samples.length - 1; i++) {
      const p = samples[i],
        q = samples[i + direction]
      if (Math.hypot(p.x - x, p.z + y) > 120) continue
      observers.push({
        stationM: direction === 1 ? p.meters : length - p.meters,
        deck: [p.x, -p.z, p.y + geo.alt],
        eyeHeightM: 1.45,
        rangeM: 100,
        fovDeg: 70,
        headingDeg: (360 + (Math.atan2(q.x - p.x, p.z - q.z) * 180) / Math.PI) % 360,
      })
    }
    if (!observers.length) continue
    if (direction < 0) observers.reverse()
    const result = await raster.visibility({
      frame,
      datum,
      observers,
      obstacles,
      completeObstacles: false,
      toleranceM: 0.1,
      maxGapM: 5,
      targets: [{ id: target, points: [[x, y, data[64 * 129 + 64] + 6]] }],
      maxRays: observers.length,
    })
    if (!result.complete) return []
    for (const w of result.windows) {
      if (w.state !== 'visible' || w.endM <= w.startM) continue
      const start = w.startM / length,
        end = w.endM / length
      windows.push({
        building: target,
        direction,
        evidence: 'model',
        start: direction > 0 ? start : 1 - end,
        end: direction > 0 ? end : 1 - start,
      })
    }
  }
  return windows
}
