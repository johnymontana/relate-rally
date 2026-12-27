// This module and the spatial WASM bridge only run inside the enrichment worker.
import { openLocal } from '@johnymontana/spatially-relate/local'
import { openSpatial } from '@johnymontana/spatially-relate'
import { corridorTiles } from './corridor.js'
import { encounters, lineReference, localPolygon } from './encounters.js'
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

function collection(type, rows) {
  return {
    type: 'FeatureCollection',
    features: rows.map(({ id, coordinates }) => ({
      type: 'Feature',
      id,
      geometry: { type, coordinates },
    })),
  }
}

// Check prepared POIs against every footprint. prepareBuildings already
// excludes points in courtyards, near either wall or claimed more than once.
function verifyPlaces(local, prepared, polygons) {
  const places = prepared.flatMap((b) => placesIn(b).map((p) => ({ id: p.id, coordinates: p.point })))
  if (!places.length) return
  const matches = local.join({ left: collection('Point', places), right: polygons, radiusM: 0 })
  for (const b of prepared) {
    for (const place of placesIn(b)) {
      const parents = matches.filter((r) => r.from === place.id)
      if (parents.length === 1 && parents[0].to === b.id) continue
      ;(b.excluded ??= []).push({ id: place.id, reason: 'unresolved' })
      if (b.places) b.places = b.places.filter((p) => p !== place)
      else delete b.place
    }
  }
}

// Keep wall approaches separate from POI projections and sight estimates.
// Only named buildings have a Locate control. Limit the finer pass to those.
function locateLandmarks(local, geo, line, prepared, rows) {
  const nearby = new Set(rows.map((r) => r.building))
  const named = prepared.filter((b) => nearby.has(b.id) && placesIn(b).length)
  if (!named.length) return
  const frame = line.route.frame
  const approaches = local.proximity({
    route: { id: 'road', frame, geom: line.asWkt() },
    targets: named.map((b) => ({ id: b.id, frame, geom: localPolygon(geo, b) })),
    radiusM: 100,
    toleranceM: 1e-7,
    maxCandidates: 1000000,
  })
  for (const hit of approaches) {
    const building = named.find((b) => b.id === hit.target)
    ;(building.approaches ??= []).push({
      start: line.at(hit.startM),
      end: line.at(hit.endM),
      closest: line.at(hit.closestM),
    })
  }
}

export async function joinFootprints(lines, buildings, wasm, geo, layers) {
  const local = await openLocal({ localWasm: wasm.localWasm })
  const polygons = collection(
    'Polygon',
    buildings.map((b) => ({ id: b.id, coordinates: rings(b).map((r) => [...r, r[0]]) })),
  )
  const rows = local
    .join({ left: collection('LineString', lines), right: polygons, radiusM: 100 })
    .map(({ from, to, distanceM }) => ({ section: from, building: to, distanceM }))
  if (!geo) return rows

  const prepared = prepareBuildings(buildings)
  verifyPlaces(local, prepared, polygons)
  const parents = new Map(buildings.map((b) => [b.id, b]))
  for (const b of prepared) {
    const faces = partitionBuilding(local, geo, parents.get(b.id))
    if (faces) b.faces = faces
  }
  const line = lineReference(geo)
  locateLandmarks(local, geo, line, prepared, rows)
  // Edits only refresh saved geometry. The full worker also needs overlay,
  // point projection and a corridor buffer for the optional aerial layer.
  if (!wasm.spatialWasm) return { rows, prepared }
  const store = await openSpatial({ ...wasm, ontology: false })
  try {
    let aerialTiles = []
    try {
      aerialTiles = corridorTiles(store, geo)
    } catch {}
    return { rows, prepared, aerialTiles, ...encounters(store, geo, prepared, layers, line) }
  } finally {
    await store.close()
  }
}
