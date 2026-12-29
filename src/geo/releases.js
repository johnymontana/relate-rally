// Product permissions and delivery permissions are separate. A service usable
// for display is not automatically a source for the distributed regional pack.
const published = ['cache', 'analyse', 'derive', 'redistribute']
const live = ['lookup', 'cache', 'analyse', 'derive']
const ign = '© IGN · Licence Ouverte 2.0'
const osm = '© OpenStreetMap contributors · ODbL 1.0 · provide the source database'
const reviewed = '2026-12-25'

function source(provider, dataset, release, notice, uses, extra = {}) {
  return {
    provider,
    dataset,
    release,
    notice,
    uses,
    reviewed,
    capture: null,
    nativeResolution: null,
    reviewOn: 'change of release, delivery service or terms',
    ...extra,
  }
}

export const registry = {
  roads: source('OpenStreetMap', 'Turini roads', '2026-12-24T16:31:19Z', osm, published),
  vegetation: source('IGN', 'BD TOPO · Camp d’Argent vegetation', null, ign, published, {
    accessed: '2026-12-26',
    reviewed: '2026-12-26',
  }),
  base: source('Overture Maps / OpenStreetMap', 'Base infrastructure', '2026-12-16.0', osm, published, {
    reviewed: '2026-12-26',
    accessed: '2026-12-26',
  }),
  presets: source('OpenStreetMap', 'Preset lines', null, osm, published),
  dem: source('IGN', 'LiDAR HD MNT', null, ign, published, {
    accessed: '2026-12',
    pitch: 1,
    backgroundPitch: 10,
  }),
  ortho: source('IGN', 'BD ORTHO', null, ign, published, { accessed: '2026-12', pitch: 3 }),
  summitOrtho: source('IGN', 'BD ORTHO · M70', null, ign, published, {
    accessed: '2026-12-26',
    pitch: 0.5,
  }),
  topo: source('IGN', 'BD TOPO', null, ign, published, { accessed: '2026-12-24' }),
  canopy: source('IGN', 'LiDAR HD MNH', null, ign, published, {
    accessed: '2026-12-24',
    pitch: 4,
    inputPitch: 0.5,
  }),
  places: source(
    'Overture Maps / Meta',
    'Places',
    '2026-12-16.0',
    'Overture Maps / Meta · CDLA Permissive 2.0 · retain agreement',
    published,
    { accessed: '2026-12-24' },
  ),
  search: source('Nominatim', 'Place search', null, osm, ['lookup', 'cache']),
  streets: source('OpenStreetMap', 'Street tiles', null, osm, ['lookup']),
  overpass: source('OpenStreetMap', 'Overpass', null, osm, live),
  'IGN LiDAR HD': source('IGN', 'LiDAR HD MNT', null, ign, live),
  'IGN BD ORTHO': source('IGN', 'BD ORTHO', null, ign, live),
  'USGS 3DEP': source('USGS', '3DEP', null, 'USGS 3DEP · source resolution varies', live),
  'Mapzen Terrain Tiles': source(
    'Mapzen',
    'Terrain Tiles',
    null,
    'Mapzen on AWS · regional credits in Map credits',
    live,
  ),
  'EOxCloudless · Sentinel-2 (2020)': source(
    'EOX',
    'EOxCloudless',
    '2020',
    'EOX · modified Copernicus Sentinel 2020 · CC BY-NC-SA 4.0 · non-commercial use only',
    live,
    { reviewed: '2026-12-29' },
  ),
  // Retained for courses saved before the 2020 mosaic replaced it.
  'EOxCloudless · Sentinel-2 (2017)': source(
    'EOX',
    'EOxCloudless',
    '2017',
    'EOX · modified Copernicus Sentinel 2017 · CC BY 4.0',
    live,
  ),
  game: source('Relate Rally', 'Simulation', '1', 'Generated for play', published),
}

export function permitted(id, operation, catalog = registry) {
  return (
    Object.hasOwn(catalog, id) &&
    !!catalog[id].reviewed &&
    !!catalog[id].notice &&
    catalog[id].uses?.includes(operation) === true
  )
}

export function packLayers(layers, catalog = registry) {
  const included = [],
    excluded = []
  for (const layer of layers) {
    if (
      !Array.isArray(layer.sources) ||
      !layer.sources.length ||
      !layer.sources.every((id) => published.every((op) => permitted(id, op, catalog)))
    ) {
      excluded.push(layer.id)
      continue
    }
    included.push(layer)
  }
  const notices = [...new Set(included.flatMap((l) => l.sources.map((id) => catalog[id].notice)))].sort()
  return { included, excluded, notices }
}

// Only explicit fields travel into the saved inventory. Never copy a provider
// request, a search term or the source record wholesale into a course.
export function inventory(course, pilot, pack) {
  const records = []
  function link(field, asset, id, method, confidence, extra = {}) {
    const item = Object.hasOwn(registry, id) ? registry[id] : undefined
    const input = pack?.layers.find((l) => l.sources.includes(id))
    records.push({
      field,
      asset,
      id: id ?? 'unknown',
      provider: item?.provider ?? 'Unknown',
      dataset: item?.dataset ?? 'Unknown',
      release: item?.release ?? null,
      accessed: item?.accessed ?? null,
      capture: item?.capture ?? null,
      notice: item?.notice ?? 'Source unavailable',
      nativeResolution: item?.nativeResolution ?? null,
      reviewed: item?.reviewed ?? null,
      uses: [...(item?.uses ?? [])],
      reviewOn: item?.reviewOn ?? null,
      pitch: item?.pitch ?? null,
      method,
      confidence: item ? confidence : 'unknown',
      ...(input && { digest: input.sha256 }),
      ...extra,
    })
  }
  const local = !!pack
  const terrain = course.terrain
  link(
    'Road',
    'route',
    course.fictional ? 'game' : local ? 'roads' : course.roadSource ? 'overpass' : 'unknown',
    course.fictional ? 'Practice generator' : 'Clipped centreline',
    course.fictional ? 'fictional' : 'mapped',
    { release: course.roadDate ?? null },
  )
  link(
    'Elevation',
    'terrain',
    terrain?.fictional ? 'game' : local ? 'dem' : terrain?.source,
    'Grid interpolation and grade smoothing',
    terrain?.fictional ? 'fictional' : 'estimated',
    { pitch: terrain?.resolution ?? null },
  )
  const evidence =
    course.linear?.visits.map((v) => v.surfaceEvidence ?? (v.inferred ? 'inferred' : 'mapped')) ??
    (course.ways ?? []).map((w) => (w.inferred ? 'inferred' : 'mapped'))
  for (const kind of new Set(evidence)) {
    const method =
      kind === 'unsupported'
        ? 'Unsupported tag, road class fallback'
        : kind === 'inferred'
          ? 'Road class and track grade'
          : local
            ? 'Normalized pack surface'
            : 'Road surface tag'
    link(
      'Surface',
      'surfaceSpans',
      course.fictional ? 'game' : local ? 'roads' : 'overpass',
      course.fictional ? 'Practice generator' : method,
      course.fictional
        ? 'fictional'
        : kind === 'unsupported'
          ? 'unknown'
          : kind === 'mapped'
            ? 'mapped'
            : 'estimated',
      { release: course.roadDate ?? null },
    )
  }
  for (const c of course.surfaceClaims ?? [])
    link('Surface', 'surfaceSpans', c.provider, c.method ?? 'Matched surface interval', c.quality, {
      release: c.release,
    })
  if (course.linear?.visits.some((v) => v.carriageway != null))
    link('Width', 'sections', 'overpass', 'OSM carriageway width', 'mapped', {
      release: course.roadDate ?? null,
    })
  if (course.geometryAssists?.minimumWidth)
    link('Width', 'sections', 'game', 'Assisted minimum clearance', 'assisted')
  for (const c of course.roadProfiles ?? [])
    if (c.confirmed && !c.ambiguous && !c.conflict)
      link('Cross section', 'sections', c.provider, c.method, 'confirmed', { release: c.release })
  if (course.imagery) {
    const { source, bounds, canvas } = course.imagery
    const pitch =
      bounds && canvas?.height
        ? Math.round((((bounds[3] - bounds[1]) * 111132) / canvas.height) * 10) / 10
        : null
    link('Image', 'imagery', local ? 'ortho' : source, 'Muted aerial color · geometry masked', 'mapped', {
      ...(course.imagery.profile && {
        capture: course.imagery.profile.capture,
        nativeResolution: course.imagery.profile.native ?? null,
        mask: course.imagery.profile.mask,
        resampling: course.imagery.profile.resampling,
      }),
      pitch,
    })
  }
  if (course.campCover)
    link('Cover', 'campCover', 'vegetation', 'Closed conifer forest mask at 6 m', 'mapped')
  for (const s of course.infrastructure ?? [])
    link('Infrastructure', s.id, 'base', 'Mapped ' + s.kind + ' with modeled dimensions', 'mapped')
  for (const s of course.structures ?? [])
    link('Structure', s.id, 'topo', 'Reviewed ' + s.kind + ' with modeled approach heights', 'confirmed', {
      digest: null,
    })
  if (pilot) {
    link('Width', 'sections', 'topo', 'Reviewed M70 carriageway match', 'mapped')
    if (pilot.coverZones?.length) link('Cover', 'coverZones', 'ortho', 'Reviewed cover boundaries', 'mapped')
    if (pilot.heights?.length) link('Cover', 'heights', 'canopy', 'Upper median of 8 × 8 cells', 'estimated')
    for (const b of pilot.buildings ?? []) {
      link(
        'Building height',
        b.id,
        b.heightSource ?? 'topo',
        b.estimate ?? 'Reviewed IGN footprint height',
        b.estimate ? 'estimated' : 'mapped',
        {
          valueM: b.height,
          selection: b.estimate ?? 'Use the height paired with the selected footprint',
        },
      )
      for (const id of new Set(b.faces?.map((f) => f.part).filter(Boolean)))
        link('Building part', id, 'topo', 'Reviewed part of ' + b.id, 'confirmed')
      for (const p of b.places ?? (b.place ? [b.place] : []))
        link('Place', p.id, 'places', 'Reviewed containment', 'mapped')
    }
  }
  return {
    schema: 1,
    pack: pack?.version ?? null,
    crs: 'OGC:CRS84',
    verticalDatum: null,
    units: 'm',
    extent: course.terrain?.bounds ?? null,
    records,
  }
}

export function affectedAssets(ledger, id, release) {
  return [
    ...new Set(
      ledger.records
        .filter((r) => r.id === id && (release === undefined || r.release === release))
        .map((r) => r.asset),
    ),
  ]
}

export function credits(ledger) {
  if (!ledger?.records) return []
  const seen = new Set()
  return ledger.records.flatMap((r) => {
    const key = r.field + '|' + r.method
    if (seen.has(key)) return []
    seen.add(key)
    return [
      [
        r.field,
        r.dataset,
        r.release ?? 'release unknown',
        r.accessed && 'accessed ' + r.accessed,
        r.pitch && r.pitch + ' m grid',
        r.method,
        r.confidence,
        r.notice,
        r.uses.includes('redistribute') ? 'Reviewed for pack use' : 'Local use only',
      ]
        .filter(Boolean)
        .join(' · '),
    ]
  })
}

// Withdrawing an image never changes the stored terrain, road or best time.
// Retain a trace of the removed record for inspection after a reload.
export function removeImagery(course, id, release) {
  const ledger = course.facts?.ledger
  if (!ledger || !affectedAssets(ledger, id, release).includes('imagery')) return course
  const records = ledger.records.filter((r) => r.asset !== 'imagery')
  const facts = {
    ...course.facts,
    observations: course.facts.observations.filter((o) => o.source !== 'image'),
    sources: course.facts.sources.filter((s) => s.id !== 'image'),
    ledger: { ...ledger, records, removed: [...(ledger.removed ?? []), { asset: 'imagery', id, release }] },
  }
  return { ...course, imagery: null, facts }
}
