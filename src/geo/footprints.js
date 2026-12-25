// This module and the spatial WASM bridge only run inside the enrichment worker.
import { openSpatial } from '@johnymontana/spatially-relate'
import { measure } from '../graph/course.js'

// Section boundaries are fractions of 3D driving distance at sample vertices.
// Keep every bend and share the boundary vertex between consecutive lines.
export function sectionLines(geo, sections) {
  const points = measure(geo.points)
  const length = points.at(-1).meters
  const coordinates = points.map(({ x, z }) => [geo.lon + x / geo.sx, geo.lat - z / geo.sz])
  let last = 0
  return sections.map(({ end }, seq) => {
    const first = last
    while (last < points.length - 1 && points[last].meters / length < end) last++
    return { id: String(seq), coordinates: coordinates.slice(first, last + 1) }
  })
}

function check(report) {
  if (report.status !== 'complete' || report.skipped || report.warnings.length || report.ontologyWarning)
    throw new Error('Incomplete spatial operation: ' + report.tool)
}

async function importLayer(store, label, type, rows) {
  const features = rows.map(({ id, coordinates }) => ({
    type: 'Feature',
    properties: { sourceKey: id },
    geometry: { type, coordinates },
  }))
  const source = new File([JSON.stringify({ type: 'FeatureCollection', features })], label + '.geojson')
  const report = await store.run('geo-import', { label, key: 'sourceKey', strict: true }, source, {
    limits: { maxFeatures: rows.length, maxTransferBytes: 1024 * 1024 },
  })
  check(report)
  if (report.nodesCreated !== rows.length) throw new Error('Incomplete ' + label + ' layer')
}

export async function joinFootprints(lines, buildings, wasm) {
  const store = await openSpatial({ ...wasm, ontology: false })
  try {
    await importLayer(store, 'Section', 'LineString', lines)
    const polygons = buildings.map(({ id, ring }) => ({ id, coordinates: [[...ring, ring[0]]] }))
    await importLayer(store, 'Building', 'Polygon', polygons)
    const report = await store.run('geo-enrich', {
      from: 'Section', to: 'Building', predicate: 'dwithin', geometry: true,
      'distance-m': 100, props: ['distanceM'],
    })
    check(report)
    const { rows } = await store.query(`MATCH (s:Section)-[r:NEAR]->(b:Building)
      RETURN s.key AS section, b.key AS building, r.distanceM AS distanceM`)
    if (rows.length !== report.details.pairs) throw new Error('Incomplete building associations')
    return rows
  } finally {
    await store.close()
  }
}
