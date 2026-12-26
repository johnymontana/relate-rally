// This module and the spatial WASM bridge only run inside the enrichment worker.
import { openSpatial } from '@johnymontana/spatially-relate'
import { corridorTiles } from './corridor.js'
import { encounters } from './encounters.js'
import { measure } from '../graph/course.js'
import { rings, placesIn, prepareBuildings } from './buildings.js'
import { partitionBuilding } from './volumes.js'

// Section boundaries are fractions of 3D driving distance including cuts inside edges.
// Keep every bend and share the boundary vertex between consecutive lines.
export function sectionLines(geo, sections) {
  const points = measure(geo.points)
  const length = points.at(-1).meters
  const coordinates = points.map(({ x, z }) => [geo.lon + x / geo.sx, geo.lat - z / geo.sz])
  let i = 1,
    cut = coordinates[0]
  return sections.map(({ end }, seq) => {
    const line = [cut]
    while (i < points.length - 1 && points[i].meters / length < end) line.push(coordinates[i++])
    if (points[i].meters / length === end) cut = coordinates[i++]
    else {
      const t = (end * length - points[i - 1].meters) / (points[i].meters - points[i - 1].meters)
      cut = coordinates[i - 1].map((x, k) => x + t * (coordinates[i][k] - x))
    }
    return { id: String(seq), coordinates: [...line, cut] }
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

export async function joinFootprints(lines, buildings, wasm, geo, layers) {
  const store = await openSpatial({ ...wasm, ontology: false })
  try {
    await importLayer(store, 'Section', 'LineString', lines)
    const polygons = buildings.map((b) => ({ id: b.id, coordinates: rings(b).map((r) => [...r, r[0]]) }))
    await importLayer(store, 'Building', 'Polygon', polygons)
    const report = await store.run('geo-enrich', {
      from: 'Section',
      to: 'Building',
      predicate: 'dwithin',
      geometry: true,
      'distance-m': 100,
      props: ['distanceM'],
    })
    check(report)
    const { rows } = await store.query(`MATCH (s:Section)-[r:NEAR]->(b:Building)
      RETURN s.key AS section, b.key AS building, r.distanceM AS distanceM`)
    if (rows.length !== report.details.pairs) throw new Error('Incomplete building associations')
    if (!geo) return rows
    const prepared = prepareBuildings(buildings)
    const places = prepared.flatMap((b) =>
      placesIn(b)
        .filter((p) => p.point)
        .map((place) => ({ id: b.id, place })),
    )
    if (places.length) {
      await importLayer(
        store,
        'Place',
        'Point',
        places.map((b) => ({ id: b.place.id, coordinates: b.place.point })),
      )
      check(
        await store.run('geo-enrich', {
          from: 'Place',
          to: 'Building',
          predicate: 'within',
        }),
      )
      const matches = await store.query(`MATCH (p:Place)-[:WITHIN]->(b:Building)
        RETURN p.key AS place, b.key AS building`)
      for (const b of places) {
        const parents = matches.rows.filter((r) => r.place === b.place.id)
        if (parents.length === 1 && parents[0].building === b.id) continue
        const feature = prepared.find((f) => f.id === b.id)
        ;(feature.excluded ??= []).push({ id: b.place.id, reason: 'unresolved' })
        if (feature.places) feature.places = feature.places.filter((p) => p.id !== b.place.id)
        else delete feature.place
      }
    }
    const parents = new Map(buildings.map((b) => [b.id, b]))
    for (const b of prepared) {
      const faces = partitionBuilding(parents.get(b.id))
      if (faces) b.faces = faces
    }
    // Failure of an optional raster plan cannot invalidate the building join.
    let aerialTiles = []
    try {
      aerialTiles = corridorTiles(store, geo)
    } catch {}
    return { rows, prepared, aerialTiles, ...encounters(store, geo, prepared, layers) }
  } finally {
    await store.close()
  }
}
