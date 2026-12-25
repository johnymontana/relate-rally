import { measure } from '../graph/course.js'
import { placesIn } from '../graph/facts.js'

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
  function fraction(edge, t) {
    const a = samples[edge].meters,
      b = samples[edge + 1].meters
    return (a + (b - a) * Math.max(0, Math.min(1, t))) / length
  }
  function at(m, edge) {
    return fraction(edge, (m - flat[edge]) / (flat[edge + 1] - flat[edge] || 1))
  }
  return { samples, length, coordinates, fraction, at }
}

export function openingLayers(geo, zones) {
  return zones.map(({ id, kind, ring, holes = [] }) => {
    const polygons = [ring, ...holes].map(
      (r) =>
        '(' +
        [...r, r[0]].map(([x, y]) => [(x - geo.lon) * geo.sx, (y - geo.lat) * geo.sz].join(' ')).join(',') +
        ')',
    )
    return { id, kind, opening: true, geom: 'POLYGON(' + polygons.join(',') + ')' }
  })
}

export function encounters(store, geo, buildings, layers = []) {
  const line = lineReference(geo)
  const frame = 'rally'
  const stations = []
  for (const b of buildings) {
    for (const place of placesIn(b)) {
      if (!place.point) continue
      const [x, y] = place.point
      const at = [(x - geo.lon) * geo.sx, (y - geo.lat) * geo.sz]
      const [projection] = store.project(
        { frame, geometry: { type: 'LineString', coordinates: line.coordinates } },
        [{ at }],
        120,
      )
      // This station locates a POI on the map. It never proves a sight line.
      const closest = projection.candidates.sort((a, b) => a.residualM - b.residualM || a.edge - b.edge)[0]
      if (closest)
        stations.push({
          building: b.id,
          place: place.id,
          offsetM: closest.offsetM,
          // Adjacent edges can both report the very same projection.
          ambiguous: projection.candidates.some(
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
    const geom = 'LINESTRING(' + line.coordinates.map((p) => p.join(' ')).join(',') + ')'
    const rows = store.overlay({
      routes: [{ id: 'road', frame, geom }],
      targets: layers.map(({ id, geom }) => ({ id, frame, geom })),
      toleranceM: 0.01,
    })
    for (const row of rows) {
      const layer = layers.find((l) => l.id === row.target)
      if (row.kind === 'inside' && layer.opening) {
        const start = line.at(row.startM, row.segment)
        const end = line.at(row.endM, row.endSegment)
        if (end > start) openings.push({ id: layer.id, kind: layer.kind, start, end })
      }
      if (row.kind === 'inside' && layer.kind === 'forest') {
        forests.push({
          id: layer.id,
          start: line.at(row.startM, row.segment),
          end: line.at(row.endM, row.endSegment),
          evidence: layer.evidence,
          minimumHeight: layer.minimumHeight,
        })
      }
      if (layer.kind !== 'water' || row.kind !== 'crossing' || !layer.assertions?.length) continue
      const atM = line.at(row.startM, row.segment) * line.length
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
