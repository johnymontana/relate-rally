import { measureAxis, projectionVisits } from '@johnymontana/spatially-relate/analysis'
import { measure } from '../graph/course.js'
import { placesIn } from './buildings.js'

// The package measures planar overlays. Map through the actual source edge,
// since pitch can change sharply between adjacent driving samples.
export function lineReference(geo) {
  const samples = measure(geo.points)
  const length = samples.at(-1).meters
  const coordinates = samples.map((p) => [p.x, -p.z])
  const flat = [0]
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1],
      b = samples[i]
    flat.push(flat[i - 1] + Math.hypot(b.x - a.x, b.z - a.z))
  }
  const axis = measureAxis(flat, samples.map((p) => p.meters))
  const fraction = (edge, t) => axis.at(edge, t).drivenM / length
  // The WASM sum and Math.hypot can disagree by a few ulps at the finish.
  const finish = flat.at(-1)
  const at = (m) => axis.forward(m > finish && m - finish < 1e-7 ? finish : m).drivenM / length
  const route = { frame: 'rally', geometry: { type: 'LineString', coordinates } }
  const asWkt = () => 'LINESTRING(' + coordinates.map((p) => p.join(' ')).join(',') + ')'
  return { samples, length, coordinates, route, fraction, at, asWkt }
}

export function localPolygon(geo, { ring, holes = [] }) {
  const polygons = [ring, ...holes].map(
    (r) =>
      '(' +
      [...r, r[0]].map(([x, y]) => [(x - geo.lon) * geo.sx, (y - geo.lat) * geo.sz].join(' ')).join(',') +
      ')',
  )
  return 'POLYGON(' + polygons.join(',') + ')'
}

export function openingLayers(geo, zones) {
  return zones.map((zone) => ({
    id: zone.id,
    kind: zone.kind,
    opening: true,
    geom: localPolygon(geo, zone),
  }))
}

export function encounters(store, geo, buildings, layers = [], line = lineReference(geo)) {
  const frame = line.route.frame
  const stations = []
  for (const b of buildings) {
    for (const place of placesIn(b)) {
      if (!place.point) continue
      const [x, y] = place.point
      const at = [(x - geo.lon) * geo.sx, (y - geo.lat) * geo.sz]
      const [projection] = store.project(line.route, [{ at }], 120)
      // This station locates a POI on the map. It never proves a sight line.
      const { active: closest, visits } = projectionVisits(line.route, at, projection.candidates)
      if (closest)
        stations.push({
          building: b.id,
          place: place.id,
          offsetM: closest.offsetM,
          ambiguous: visits.some(
            (other) =>
              Math.abs(other.distanceM - closest.distanceM) > 10 && other.residualM - closest.residualM < 1,
          ),
          at: line.fraction(closest.edge, closest.edgeFraction),
        })
    }
  }
  const forests = [],
    crossings = [],
    openings = []
  if (layers.length) {
    const rows = store.overlay({
      routes: [{ id: 'road', frame, geom: line.asWkt() }],
      targets: layers.map(({ id, geom }) => ({ id, frame, geom })),
      toleranceM: 0.01,
    })
    for (const row of rows) {
      const layer = layers.find((l) => l.id === row.target)
      if (row.kind === 'inside' && layer.opening) {
        const start = line.at(row.startM)
        const end = line.at(row.endM)
        if (end > start) openings.push({ id: layer.id, kind: layer.kind, start, end })
      }
      if (row.kind === 'inside' && layer.kind === 'forest') {
        forests.push({
          id: layer.id,
          start: line.at(row.startM),
          end: line.at(row.endM),
          evidence: layer.evidence,
          minimumHeight: layer.minimumHeight,
        })
      }
      if (layer.kind !== 'water' || row.kind !== 'crossing' || !layer.assertions?.length) continue
      const atM = line.at(row.startM) * line.length
      const result = store.assessCrossing({
        pair: ['road', layer.id],
        occurrence: row.occurrence,
        atM,
        lengthM: line.length,
        toleranceM: 0.1,
        assertions: layer.assertions,
      })
      const road = result.pair.indexOf('road')
      if (
        result.structures[road]?.known !== 'bridge' ||
        result.warnings.length ||
        result.vertical !== (road === 0 ? 'firstAbove' : 'secondAbove')
      )
        continue
      const [start, end] = result.windowM
      if (end > start)
        crossings.push({
          bridge: layer.bridge,
          water: layer.id,
          start: start / line.length,
          end: end / line.length,
          evidence: layer.evidence,
        })
    }
  }
  return { stations, forests, crossings, ...(openings.length && { openings }) }
}
