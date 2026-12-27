import { reverseInfrastructure, validInfrastructure } from '../geo/infrastructure.js'
import { reverseSide } from '../geo/cover.js'
// Only compact facts go into IndexedDB. Fractions refer to one directed
// traversal of the smoothed line, including repeated visits to a coordinate.
import { placesIn, rings, validRing } from '../geo/buildings.js'
export { placesIn } from '../geo/buildings.js'
import { applyProfiles, validateProfile } from '../geo/width.js'
import { inventory } from '../geo/releases.js'
import { pinned } from '../geo/region.js'
import { partition, flipSection, validateLinear } from '../geo/references.js'
import { measure } from './course.js'

function splitLine(samples, length, ways) {
  const rows = []
  let index = 0
  for (let i = 1; i < samples.length; i++) {
    const start = samples[i - 1].meters / length
    const end = samples[i].meters / length
    if (start === end) continue
    while (index + 1 < ways.length && (start + end) / 2 >= ways[index].end) index++
    const way = ways[index]?.id ?? null
    const last = rows.at(-1)
    if (last?.way === way && (end - last.start) * length <= 40) last.end = end
    else rows.push({ start, end, way, width: null, cover: 'unknown' })
  }
  return rows
}

export function courseFacts(course, geo, pilot) {
  const samples = measure(geo.points)
  const length = samples.at(-1).meters
  const ways = (course.ways ?? []).map((w) => ({ ...w, end: w.end / course.length }))
  const sections =
    pilot?.sections ??
    (course.linear ? partition(course.linear, length, course.materialRows) : splitLine(samples, length, ways))
  const terrain = course.terrain ?? {}
  const fictional = !!course.fictional
  const branches = (course.branches ?? pilot?.branches ?? []).map(({ anchor, ...b }) => ({
    ...b,
    ...(course.linear && { at: course.linear.anchors[anchor][1] / length }),
  }))
  const date = pilot?.sourceDate
  const sources = [
    { id: 'roads', name: fictional ? 'Practice generator' : 'OpenStreetMap', date: course.roadDate ?? null },
    {
      id: 'dem',
      name: terrain.source ?? 'Unknown terrain',
      resolution: terrain.resolution ?? null,
      ...(terrain.nativeResolution > 0 && { nativeResolution: terrain.nativeResolution }),
      backgroundResolution: terrain.backgroundResolution ?? null,
    },
    { id: 'game', name: 'Rally road model', release: '1' },
  ]
  const observations = [
    {
      id: 'unsupported',
      source: 'roads',
      method: 'Unsupported tag, using road class fallback',
      confidence: 'unknown',
    },
    {
      id: 'conflict',
      source: 'game',
      method: 'Conflicting observations, using base road preset',
      confidence: 'unknown',
      conflict: true,
    },
    {
      id: 'mapped',
      source: 'roads',
      method: course.pack ? 'Pack surface classification, original tag unavailable' : 'Road surface tag',
      confidence: 'mapped',
    },
    { id: 'inferred', source: 'roads', method: 'Road class and track grade', confidence: 'estimated' },
    {
      id: 'legacy',
      source: 'game',
      method: 'Saved material, original source unavailable',
      confidence: 'unknown',
    },
    { id: 'practice', source: 'roads', method: 'Generated practice road', confidence: 'fictional' },
    { id: 'default', source: 'game', method: 'Default carriageway', confidence: 'unknown' },
    {
      id: 'grade',
      source: 'dem',
      method: course.fit?.metrics ? course.fit.method : 'Smoothed elevation samples',
      confidence: terrain.fictional || fictional ? 'fictional' : terrain.source ? 'estimated' : 'unknown',
    },
  ]
  for (const c of course.surfaceClaims ?? []) {
    const id = 'material/' + c.id
    sources.push({ id, name: c.provider, release: c.release })
    observations.push({
      id,
      source: id,
      confidence: c.quality,
      method: c.method ?? 'Matched surface interval',
      visit: c.visit,
      subject: course.linear.visits[c.visit].sourceKey,
      field: 'surface',
      unit: 'category',
      raw: c.raw ?? c.surface,
      value: c.surface,
      start: c.start,
      end: c.end,
    })
  }
  if (course.imagery) {
    sources.push({ id: 'image', name: course.imagery.source })
    observations.push({
      id: 'aerial',
      source: 'image',
      method: 'Aerial mosaic resampled on terrain',
      confidence: 'mapped',
    })
  }
  if (pilot) {
    sources.push(
      { id: 'topo', name: 'IGN BD TOPO', date },
      { id: 'canopy', name: 'IGN LiDAR HD MNH', date, resolution: 4 },
      { id: 'places', name: 'Overture Places / Meta', date, release: '2026-12-16.0' },
    )
    observations.push(
      { id: 'height', source: 'topo', method: 'Height of the reviewed IGN footprint', confidence: 'mapped' },
      { id: 'width', source: 'topo', method: 'Reviewed M70 carriageway match', confidence: 'mapped' },
      {
        id: 'forest',
        source: 'canopy',
        method: 'Six side probes on a 4 m grid from 0.5 m samples',
        confidence: 'estimated',
      },
      {
        id: 'model',
        source: 'dem',
        method: '2 m terrain rays, partial obstacle coverage',
        dependsOn: ['grade', 'height', 'forest'],
        confidence: 'estimated',
      },
      {
        id: 'near',
        source: 'topo',
        method: pilot.proximity === 'footprint' ? 'Full footprint distance' : 'Corner approximation',
        confidence: 'estimated',
      },
      { id: 'place', source: 'places', method: 'Reviewed footprint containment', confidence: 'mapped' },
    )
  }
  if (pilot?.coverZones?.length) {
    sources.push({ id: 'coverMap', name: 'IGN BD ORTHO', date })
    observations.push({
      id: 'coverMap',
      source: 'coverMap',
      method: 'Reviewed side-band cover',
      confidence: 'mapped',
    })
  }
  const parts = []
  for (const b of pilot?.buildings ?? []) {
    if (b.estimate)
      observations.push({
        id: 'height/' + b.id,
        source: b.heightSource,
        method: b.estimate,
        confidence: 'estimated',
        field: 'height',
        subject: b.id,
        value: b.height,
        unit: 'm',
      })
    for (const id of new Set(b.faces?.map((f) => f.part).filter(Boolean))) {
      const evidence = 'part/' + id
      parts.push({ id, building: b.id, evidence })
      observations.push({
        id: evidence,
        source: 'topo',
        method: 'Reviewed building part',
        confidence: 'confirmed',
        subject: id,
      })
    }
  }
  if (course.structures?.length) {
    sources.push({ id: 'crossingSurvey', name: 'IGN BD TOPO · D2566', date: '2026-12-24' })
    for (const s of course.structures) {
      if (!observations.some((o) => o.id === s.evidence))
        observations.push({
          id: s.evidence,
          source: 'crossingSurvey',
          method: 'Reviewed road position and OSM span',
          confidence: 'confirmed',
          subject: s.id,
        })
    }
    observations.find((o) => o.id === 'grade').method += ' · modeled crossing grades from IGN approaches'
  }
  applyProfiles(course, sections, sources, observations)
  const ledger = inventory(course, pilot, course.pack?.version === pinned.version ? pinned : null)
  for (const [source, field] of [
    ['roads', 'Road'],
    ['image', 'Image'],
    ['dem', 'Elevation'],
  ]) {
    const target = sources.find((s) => s.id === source)
    const record = ledger.records.find((r) => r.field === field)
    if (target && record) {
      target.release = record.release
      target.date ??= record.accessed
      target.resolution ??= record.pitch
    }
  }
  // Surface transitions remain exactly those used by Road.surfaceAt. Preserve
  // changes in evidence even when consecutive links use the same material.
  const surfaces = course.materialRows ?? []
  let start = 0
  if (!course.materialRows)
    for (const span of course.surfaceSpans ?? [{ surface: course.surface, end: 1 }]) {
      const cuts = ways.filter((w) => w.end > start && w.end < span.end).map((w) => w.end)
      for (const end of [...cuts, span.end]) {
        const way = ways.find((w) => w.end >= end)
        const evidence = fictional
          ? 'practice'
          : !way
            ? 'legacy'
            : way.inferred === false
              ? 'mapped'
              : 'inferred'
        surfaces.push({ start, end, surface: span.surface, evidence, way: way?.id ?? null })
        start = end
      }
    }
  const forests = sections.flatMap((s) =>
    s.cover === 'forest'
      ? [
          {
            id: 'summit',
            start: s.start,
            end: s.end,
            evidence: s.mappedCover ? 'coverMap' : 'forest',
            ...(s.treeSide
              ? {
                  side: s.treeSide,
                  valid: s.validCover,
                  density: s.treeDensity,
                  ...(s.canopyM != null && { minimumHeight: 5, medianM: s.canopyM, p90M: s.canopyP90 }),
                }
              : { minimumHeight: 5 }),
          },
        ]
      : [],
  )
  forests.push(...(pilot?.spatial?.forests ?? []))
  return {
    version: 1,
    ledger,
    ...(course.linear && { linear: course.linear }),
    revision: course.id,
    reversed: false,
    length,
    planned: course.length,
    fictional,
    altitude: geo.alt,
    sections,
    surfaces,
    sources,
    observations,
    forests,
    ...(branches.length && { branches }),
    ...(pilot?.spatial?.openings && { openings: pilot.spatial.openings }),
    buildings: pilot?.buildings ?? [],
    ...(course.structures?.length && { structures: course.structures }),
    crossings: [
      ...(pilot?.spatial?.crossings ?? []),
      ...(course.structures ?? [])
        .filter((s) => s.kind === 'bridge' && s.lower?.startsWith('TRON_EAU'))
        .map((s) => ({ bridge: s.id, water: s.lower, start: s.start, end: s.end, evidence: s.evidence })),
    ],
    views: pilot?.spatial?.views ?? [],
    ...(pilot?.spatial?.outlooks?.length && { outlooks: pilot.spatial.outlooks }),
    parts,
    stations:
      pilot?.spatial?.stations?.filter((s) => pilot.buildings?.some((b) => b.id === s.building)) ?? [],
  }
}

export function reverseFacts(facts) {
  const flip = (rows) => rows.map((r) => ({ ...r, start: 1 - r.end, end: 1 - r.start })).reverse()
  return {
    ...facts,
    reversed: !facts.reversed,
    sections: facts.sections.map(flipSection).reverse(),
    surfaces: flip(facts.surfaces),
    forests: flip(facts.forests).map((f) => (f.side ? { ...f, side: reverseSide(f.side) } : f)),
    ...(facts.branches && {
      branches: facts.branches.map((b) => (b.at == null ? b : { ...b, at: 1 - b.at })),
    }),
    ...(facts.openings && { openings: flip(facts.openings) }),
    crossings: flip(facts.crossings),
    ...(facts.infrastructure && { infrastructure: reverseInfrastructure(facts.infrastructure) }),
    ...(facts.structures && { structures: flip(facts.structures) }),
    ...(facts.outlooks && { outlooks: flip(facts.outlooks).map((v) => ({ ...v, direction: -v.direction })) }),
    views: flip(facts.views).map((v) => ({ ...v, direction: -v.direction })),
    stations: facts.stations.map((s) => ({
      ...s,
      at: 1 - s.at,
      ...(s.offsetM != null && { offsetM: -s.offsetM }),
    })),
    buildings: reverseBuildings(facts.buildings, facts.sections.length),
  }
}

export function reverseBuildings(buildings, count) {
  return buildings.map((b) => ({
    ...b,
    near: b.near.map((i) => count - 1 - i).reverse(),
    ...(b.distances && { distances: b.distances.slice().reverse() }),
    ...(b.approaches && {
      approaches: b.approaches.toReversed().map(({ start, end, closest }) => ({
        start: 1 - end,
        end: 1 - start,
        closest: 1 - closest,
      })),
    }),
  }))
}

export function validateFacts(facts, id, length, spans) {
  function require(condition, path) {
    if (!condition) throw new Error('Invalid geographic revision' + (path ? ' at ' + path : '') + '.')
  }
  const validKey = (k) => typeof k === 'string' && k.trim().length > 0
  function keys(rows) {
    const ids = new Set(rows.map((r) => r.id))
    require(ids.size === rows.length && [...ids].every(validKey))
    return ids
  }
  function intervals(rows, chain = false) {
    let last = 0
    for (const { start, end } of rows) {
      require(Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start < end && end <= 1)
      if (chain) require(start === last)
      last = end
    }
    if (chain) require(last === 1)
  }
  require(facts.version === 1 && validKey(id) && facts.revision === id && typeof facts.reversed === 'boolean')
  require(Number.isFinite(facts.length) && facts.length > 0 && Math.abs(facts.length - length) < 0.001)
  require(Number.isFinite(facts.altitude) && Number.isFinite(facts.planned) && facts.planned > 0)
  keys(facts.branches ?? [])
  for (const b of facts.branches ?? []) {
    require(b.kind === 'branch' && validKey(b.junction) && Number.isSafeInteger(b.level))
    require(b.at == null || (Number.isFinite(b.at) && b.at >= 0 && b.at <= 1))
    require(Number.isFinite(b.radius) && b.radius >= 1 && b.radius <= 6)
    require(
      b.line.length >= 2 &&
        b.line.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)),
    )
  }
  intervals(facts.openings ?? [])
  for (const o of facts.openings ?? []) require(validKey(o.id) && validKey(o.kind))
  intervals(facts.sections, true)
  intervals(facts.surfaces, true)
  if (facts.linear) validateLinear(facts)
  if (facts.campCover)
    require(facts.campCover.bounds?.length === 4 &&
      facts.campCover.bounds.every(Number.isFinite) &&
      facts.campCover.rows?.length === 90 &&
      facts.campCover.rows.every((r) => /^[01]{150}$/.test(r)), 'campCover')
  if (facts.infrastructure) require(validInfrastructure(facts.infrastructure), 'infrastructure')
  const sources = keys(facts.sources)
  for (const s of facts.sources) require(validKey(s.name))
  const observations = keys(facts.observations)
  const buildings = keys(facts.buildings)
  keys(facts.parts)
  const byId = new Map(facts.observations.map((o) => [o.id, o]))
  const checking = new Set(),
    checked = new Set()
  function checkObservation(id) {
    if (checked.has(id)) return
    const o = byId.get(id)
    const path = 'observations.' + id
    require(o && !checking.has(id), path + '.dependency')
    require(sources.has(o.source) && validKey(o.confidence) && validKey(o.method), path + '.source')
    if (o.unit !== undefined) require(['m', 'ratio', 'category', 'boolean'].includes(o.unit), path + '.unit')
    if (o.start !== undefined || o.end !== undefined)
      require(Number.isFinite(o.start) &&
        Number.isFinite(o.end) &&
        o.start >= 0 &&
        o.start < o.end &&
        o.end <= 1, path + '.interval')
    if (o.visit !== undefined) {
      const visit = facts.linear?.visits[o.visit]
      require(visit && visit.sourceKey === o.subject && validKey(o.subject), path + '.subject')
      require(o.start >= visit.start && o.end <= visit.end, path + '.interval')
    }
    if (o.from !== undefined || o.to !== undefined)
      require(Number.isFinite(o.from) &&
        Number.isFinite(o.to) &&
        o.from >= 0 &&
        o.to <= 1 &&
        o.from < o.to, path + '.sourceRange')
    checking.add(id)
    for (const other of o.dependsOn ?? []) checkObservation(other)
    checking.delete(id)
    checked.add(id)
  }
  for (const id of observations) checkObservation(id)
  require(observations.has('grade'))
  for (const s of facts.sections) {
    require(s.width === null || (Number.isFinite(s.width) && s.width > 0))
    validateProfile(s)
    for (const field of ['shoulder', 'bank']) {
      const id = s[field + 'Evidence']
      if (!id) continue
      const o = byId.get(id)
      require(o?.field === field &&
        o.visit === s.visit &&
        o.value === (field === 'bank' && facts.reversed ? -s[field] : s[field]), 'sections.' + field)
    }
    const width = byId.get(s.widthEvidence ?? (s.width === null ? 'default' : 'width'))
    require(width, 'sections.widthEvidence')
    if (s.widthEvidence) {
      const start = facts.reversed ? 1 - s.end : s.start,
        end = facts.reversed ? 1 - s.start : s.end
      require(width.field === 'width' &&
        width.unit === 'm' &&
        !width.conflict &&
        !width.ambiguous &&
        width.visit === s.visit &&
        width.value === s.width &&
        start >= width.start - 1e-12 &&
        end <= width.end + 1e-12, 'sections.widthEvidence')
    }
    require(['unknown', 'open', 'forest'].includes(s.cover))
    if (s.validCover != null) require(Number.isFinite(s.validCover) && s.validCover >= 0 && s.validCover <= 1)
    if (s.treeSide) {
      require(s.cover === 'forest' && ['left', 'right', 'both'].includes(s.treeSide))
      require(Number.isFinite(s.treeDensity) && s.treeDensity > 0 && s.treeDensity <= 1)
      if (s.canopyM != null)
        require(
          Number.isFinite(s.canopyM) &&
            s.canopyM >= 5 &&
            Number.isFinite(s.canopyP90) &&
            s.canopyP90 >= s.canopyM &&
            s.canopyP90 <= 35,
        )
    }
  }
  let i = 0
  for (const s of facts.surfaces) {
    require(observations.has(s.evidence) && spans[i]?.surface === s.surface && s.end <= spans[i].end)
    for (const id of s.claims ?? []) {
      const o = byId.get(id)
      const a = facts.reversed ? 1 - s.end : s.start,
        b = facts.reversed ? 1 - s.start : s.end
      require(o?.field === 'surface' && o.start <= a + 1e-12 && o.end >= b - 1e-12, 'surfaces.claims')
    }
    if (s.evidence === 'conflict') require(s.claims?.length > 1, 'surfaces.conflict')
    if (s.evidence.startsWith('material/'))
      require(s.claims?.includes(s.evidence) && byId.get(s.evidence).value === s.surface, 'surfaces.evidence')
    if (s.end === spans[i].end) i++
  }
  require(i === spans.length)
  for (const f of [facts.forests, facts.crossings, facts.views, facts.structures ?? []]) intervals(f)
  for (const [i, s] of (facts.structures ?? []).entries()) {
    const o = byId.get(s.evidence)
    require(validKey(s.id) &&
      ['bridge', 'tunnel', 'culvert', 'ford'].includes(s.kind) &&
      o?.subject === s.id &&
      o.confidence === 'confirmed' &&
      !o.ambiguous &&
      !o.conflict &&
      (s.lower === null || validKey(s.lower)) &&
      s.clearance === null &&
      (i === 0 || s.start >= facts.structures[i - 1].end), 'structures')
  }
  for (const f of facts.forests) require(validKey(f.id) && observations.has(f.evidence))
  for (const s of facts.stations)
    require(validKey(s.building) &&
      Number.isFinite(s.at) &&
      s.at >= 0 &&
      s.at <= 1 &&
      (s.offsetM === undefined || Number.isFinite(s.offsetM)) &&
      (!facts.linear ||
        facts.buildings.some(
          (b) => b.id === s.building && placesIn(b).some((p) => p.id === s.place),
        )), 'stations.' + s.place)
  for (const b of facts.buildings) {
    require(observations.has('near') && (!placesIn(b).length || observations.has('place')))
    require(Number.isFinite(b.height) && b.height > 0 && b.ring.length >= 3)
    require(rings(b).every(validRing))
    if (b.estimate) require(observations.has('height/' + b.id))
    for (const face of b.faces ?? []) {
      require(rings(face).every(validRing))
      if (!face.part) continue
      require(
        facts.parts.some(
          (p) =>
            p.id === face.part && p.building === b.id && byId.get(p.evidence)?.confidence === 'confirmed',
        ),
      )
      require(
        Number.isFinite(face.height) &&
          Number.isFinite(face.minHeight) &&
          face.minHeight >= 0 &&
          face.height > face.minHeight &&
          face.height <= 60,
      )
    }
    if (b.approaches) {
      require(Array.isArray(b.approaches) && b.distances && placesIn(b).length)
      let prior = -1
      for (const { start, closest, end } of b.approaches) {
        // Tangency may be a single station.
        require(
          [start, closest, end].every(Number.isFinite) &&
            start > prior && 0 <= start && start <= closest && closest <= end && end <= 1,
        )
        prior = end
      }
    }
    require(!b.distances || b.distances.length === b.near.length)
    b.near.forEach((seq, j) => {
      require(Number.isInteger(seq) && seq >= 0 && seq < facts.sections.length && (!j || seq > b.near[j - 1]))
      if (b.distances)
        require(Number.isFinite(b.distances[j]) && b.distances[j] >= 0 && b.distances[j] <= 100)
    })
  }
  const places = facts.buildings.flatMap(placesIn)
  keys(places)
  for (const p of places) require(validKey(p.name) && validKey(p.category))
  for (const p of facts.parts) require(buildings.has(p.building))
  intervals(facts.outlooks ?? [])
  for (const v of facts.views) {
    if (v.bridge != null) require(v.building == null && facts.crossings.some((c) => c.bridge === v.bridge))
    else require(buildings.has(v.building))
  }
  for (const v of facts.outlooks ?? []) require(validKey(v.id))
  for (const v of [...facts.views, ...(facts.outlooks ?? [])]) {
    require([1, -1].includes(v.direction))
    require(v.state === undefined || ['visible', 'blocked', 'unknown'].includes(v.state))
    if (v.occurrence !== undefined) require(Number.isSafeInteger(v.occurrence) && v.occurrence >= 0)
  }
  for (const c of facts.crossings) require(validKey(c.bridge) && validKey(c.water))
}
