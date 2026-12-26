import { surveyLinks } from '../geo/support.js'
// Each openStage owns one isolated Relate database. Only plain query results
// leave it. The driving NEXT chain is never used to order geographic visits.
import { interiorMetres } from '@johnymontana/spatially-relate'
import { placesIn } from './facts.js'

// Union each confidence class on the final driven axis, including fragments
// split by section joins. Do not count edges, which vary greatly in length.
export function materialCoverage(rows, observations) {
  const confidence = new Map(observations.map((o) => [o.id, o.confidence]))
  const groups = { mapped: [], estimated: [], unknown: [], edited: [], fictional: [] }
  for (const r of rows) {
    const level = confidence.get(r.evidence)
    const group = level === 'reviewed' || level === 'imported' ? 'mapped' : level
    const list = Object.hasOwn(groups, group) ? groups[group] : groups.unknown
    list.push({ route: 'road', part: 0, kind: 'inside', startM: r.start, endM: r.end })
  }
  return Object.fromEntries(Object.entries(groups).map(([key, items]) => [key, interiorMetres(items)]))
}

function geographicQueries(query, length) {
  function landmarks(from = 0, to = length) {
    if (to <= from) return []
    return query(
      `MATCH (s:RoadSection)-[n:PASSES_NEAR]->(b:Building)-[:CONTAINS]->(p:Place)
      WHERE s.end > $from AND s.start < $to
      RETURN s.seq AS seq, s.start AS start, s.end AS end, b.key AS building, p.key AS place,
        p.name AS name, p.category AS category, n.distanceM AS distanceM
      ORDER BY seq, building, place`,
      { from, to },
    )
  }
  function forests(from = 0, to = length) {
    if (to <= from) return []
    return query(
      `MATCH (s:RoadSection)-[r:SURROUNDED_BY]->(f:Forest)
      WHERE r.end > $from AND r.start < $to
      RETURN f.key AS id, s.seq AS seq, r.start AS start, r.end AS end, r.evidence AS evidence,
        r.side AS side, r.density AS density, r.valid AS valid, r.medianM AS medianM, r.p90M AS p90M
      ORDER BY start, end, id`,
      { from, to },
    )
  }
  function forestMetres(from = 0, to = length) {
    if (to <= from) return 0
    return interiorMetres(
      forests(from, to).map((r) => ({
        route: 'stage',
        part: 0,
        kind: 'inside',
        startM: Math.max(from, r.start),
        endM: Math.min(to, r.end),
      })),
    )
  }
  function crossings(from = 0, to = length) {
    if (to <= from) return []
    return query(
      `MATCH (s:RoadSection)-[r:CROSSES]->(b:Bridge)-[w:CROSSES]->(v:Water)
      WHERE r.end > $from AND r.start < $to AND r.visit = w.visit
      RETURN DISTINCT b.key AS bridge, v.key AS water, r.start AS start, r.end AS end,
        r.evidence AS evidence ORDER BY start, bridge, water`,
      { from, to },
    )
  }
  function visible(from = 0, to = length) {
    if (to <= from) return []
    return query(
      `MATCH (b:Building)-[v:VISIBLE_FROM]->(s:RoadSection)
      WHERE v.end > $from AND v.start < $to
      RETURN b.key AS building, s.seq AS seq, v.start AS start, v.end AS end,
        v.evidence AS evidence ORDER BY start, building, seq`,
      { from, to },
    )
  }
  function provenance(m, field) {
    return query(
      `MATCH (r:RoadSection)-[e:SUPPORTED_BY]->(o:Observation)-[:FROM_SOURCE]->(v:SourceRelease)
      WHERE r.start <= $m AND (r.end > $m OR ($m = $length AND r.end = $length))
        AND e.field = $field AND e.start <= $m AND (e.end > $m OR ($m = $length AND e.end = $length))
      RETURN r.seq AS seq, e.way AS way, e.field AS field, e.value AS value, e.start AS start,
        e.end AS end, o.id AS observation, o.method AS method, o.confidence AS confidence,
        v.id AS source, v.name AS name, v.release AS release, v.date AS date, v.resolution AS resolution
      ORDER BY observation, value`,
      { m, field, length },
    )
  }
  return { landmarks, forests, forestMetres, crossings, visible, provenance }
}

export function stageGeography(query, facts, pilot, samples) {
  if (!facts) return { geography: null, geographic: null }
  const { revision, buildings } = facts
  const length = samples.at(-1).meters
  const batch = (rows, statement) => {
    for (let i = 0; i < rows.length; i += 128)
      query('UNWIND $rows AS r ' + statement, { rows: rows.slice(i, i + 128) })
  }
  // Labels and properties are fixed by the schema. Values always use parameters.
  for (const label of [
    'RoadSection',
    'RoadsideFeature',
    'Building',
    'Forest',
    'Bridge',
    'Water',
    'Observation',
    'SourceRelease',
  ]) {
    const field = ['Observation', 'SourceRelease'].includes(label)
      ? 'id'
      : label === 'RoadSection'
        ? 'seq'
        : 'key'
    query(`CREATE INDEX by${label} FOR (n:${label}) ON (n.${field})`)
  }
  query('MATCH (s:Stage) SET s.revision = $revision, s.reversed = $reversed', {
    revision,
    reversed: facts.reversed,
  })
  batch(facts.sources, 'CREATE (v:SourceRelease) SET v = r')
  batch(
    facts.observations,
    `MATCH (v:SourceRelease {id:r.source})
    CREATE (o:Observation)-[:FROM_SOURCE]->(v) SET o = r`,
  )

  let sample = 1
  function height(m) {
    while (sample < samples.length - 1 && samples[sample].meters < m) sample++
    const a = samples[sample - 1],
      b = samples[sample]
    return facts.altitude + a.y + ((b.y - a.y) * (m - a.meters)) / (b.meters - a.meters || 1)
  }
  batch(
    facts.observations.flatMap((o) => (o.dependsOn ?? []).map((parent) => ({ id: o.id, parent }))),
    'MATCH (a:Observation {id:r.id}),(b:Observation {id:r.parent}) CREATE (a)-[:DEPENDS_ON]->(b)',
  )
  const visits = facts.sections.map((s, seq) => {
    const start = s.start * length,
      end = s.end * length
    return {
      ...s,
      key: revision + (facts.reversed ? '/r/' : '/f/') + seq,
      seq,
      start,
      end,
      low: height(start),
      high: height(end),
    }
  })
  batch(
    visits,
    `MATCH (stage:Stage)
    CREATE (stage)-[:CONTAINS]->(s:RoadSection) SET s = r
    CREATE (s)-[:DERIVED_FROM]->(:SourceSpan {way:r.way, start:r.start, end:r.end,
      sourceKey:r.sourceKey, visit:r.visit, sourceStart:r.sourceStart, sourceEnd:r.sourceEnd})
    CREATE (s)-[:HAS_PROFILE]->(:ElevationProfile {startM:r.low, endM:r.high})`,
  )
  batch(
    visits.slice(1).map((s) => ({ a: s.seq - 1, b: s.seq })),
    `
    MATCH (a:RoadSection {seq:r.a}), (b:RoadSection {seq:r.b}) CREATE (a)-[:NEXT_SECTION]->(b)`,
  )

  const surveys = surveyLinks(visits, pilot?.widthSupport)
  batch(
    surveys,
    `MATCH (s:RoadSection {seq:r.seq})
    MERGE (w:SurveyRoad {key:r.id,release:r.survey})
    CREATE (s)-[:MATCHED_WIDTH {low:r.low,high:r.high,way:r.way,width:r.width,residual:r.residual}]->(w)`,
  )
  const inMetres = (r) => ({ ...r, start: r.start * length, end: r.end * length })
  const overlap = (r, s) => r.start < s.end && r.end > s.start
  const clips = (rows) =>
    rows.flatMap((r) =>
      visits
        .filter((s) => overlap(s, r))
        .map((s) => ({
          ...r,
          seq: s.seq,
          start: Math.max(r.start, s.start),
          end: Math.min(r.end, s.end),
        })),
    )
  // Place topology-backed junctions on the calibrated visit boundary. Never
  // snap a side road to a coincident section on another level.
  const entrances = (facts.branches ?? [])
    .filter((b) => b.at != null)
    .map((b) => {
      const at = b.at * length
      return {
        id: b.id,
        kind: b.kind,
        junction: b.junction,
        level: b.level,
        start: at,
        end: at,
        seq: visits.find((s) => s.end > at)?.seq ?? visits.length - 1,
      }
    })
  const openings = (facts.openings ?? []).map(inMetres)
  const features = new Map(
    [...entrances, ...openings].map((r) => [
      r.id,
      { id: r.id, kind: r.kind, level: r.level ?? 0, junction: r.junction },
    ]),
  )
  batch(
    [...features.values()],
    'CREATE (:RoadsideFeature {key:r.id, kind:r.kind, level:r.level, junction:r.junction})',
  )
  batch(
    [...entrances, ...clips(openings)],
    `MATCH (s:RoadSection {seq:r.seq}), (f:RoadsideFeature {key:r.id})
    CREATE (s)-[:BORDERS {start:r.start, end:r.end}]->(f)`,
  )
  batch(
    openings,
    `MATCH (f:RoadsideFeature {key:r.id})
    CREATE (f)-[:ENTERED_AT]->(:RoadEvent {at:r.start})
    CREATE (f)-[:EXITED_AT]->(:RoadEvent {at:r.end})`,
  )
  const infrastructure = facts.infrastructure ?? []
  batch(
    infrastructure.map((f) => ({ id: f.id, kind: f.kind, osm: f.osm, held: !!f.reason })),
    'CREATE (:Infrastructure {key:r.id, kind:r.kind, osm:r.osm, held:r.held})',
  )
  batch(
    infrastructure.flatMap((f) =>
      f.locations.map((v) => {
        const m = v.at * length
        return {
          id: f.id,
          seq: visits.find((s) => s.end > m)?.seq ?? visits.length - 1,
          m,
          offset: v.offset,
          distance: v.distance,
          vertex: v.vertex,
          ambiguous: f.ambiguous,
        }
      }),
    ),
    `MATCH (s:RoadSection {seq:r.seq}), (f:Infrastructure {key:r.id})
    CREATE (s)-[:NEAR_INFRASTRUCTURE {at:r.m, offset:r.offset, distance:r.distance, vertex:r.vertex, ambiguous:r.ambiguous}]->(f)`,
  )
  const materials = clips(facts.surfaces.map(inMetres))
  const cover = clips(facts.forests.map(inMetres))
  const evidence = []
  function support(row, field, value, observation) {
    evidence.push({
      seq: row.seq,
      way: row.way ?? visits[row.seq].way,
      start: row.start,
      end: row.end,
      field,
      value,
      observation,
    })
  }
  const observed = new Set(facts.observations.map((o) => o.id))
  for (const s of visits) {
    if (observed.has('aerial')) support(s, 'image', 'imagery', 'aerial')
    support(s, 'width', s.width, s.widthEvidence ?? (s.width === null ? 'default' : 'width'))
    if (s.shoulderEvidence) support(s, 'shoulder', s.shoulder, s.shoulderEvidence)
    if (s.bankEvidence) support(s, 'bank', s.bank, s.bankEvidence)
    support(s, 'grade', (s.high - s.low) / (s.end - s.start), 'grade')
  }
  for (const r of materials) support(r, 'surface', r.surface, r.evidence)
  for (const r of cover) support(r, 'forest', r.id, r.evidence)
  const confirmed = new Set(
    facts.observations
      .filter((o) => o.confidence === 'confirmed' && !o.ambiguous && !o.conflict)
      .map((o) => o.id),
  )
  const eligible = (r) => r.evidence !== 'model' && confirmed.has(r.evidence) && !r.ambiguous && !r.conflict
  const crossings = facts.crossings.filter(eligible).map((c, visit) => ({ ...inMetres(c), visit }))
  const structures = (facts.structures ?? []).filter(eligible).map(inMetres)
  const clear = (v) => v.state === undefined || v.state === 'visible'
  const bridgeViews = facts.views
    .filter((v) => v.bridge && v.direction === 1 && clear(v) && eligible(v))
    .map(inMetres)
  const visible = clips(
    facts.views.filter((v) => v.building && v.direction === 1 && clear(v) && eligible(v)).map(inMetres),
  )
  const tests = clips(
    facts.views.filter((v) => v.building && v.direction === 1 && v.evidence === 'model').map(inMetres),
  )
  const modeled = tests.filter(clear)
  const outlooks = clips(
    (facts.outlooks ?? [])
      .filter((v) => v.direction === 1 && clear(v) && (v.evidence === 'model' || eligible(v)))
      .map((v) => ({ ...inMetres(v), confirmed: eligible(v) })),
  )
  for (const r of outlooks) support(r, 'outlook', r.id, r.evidence)
  for (const r of clips(
    structures.filter((s) => !crossings.some((c) => c.bridge === s.id && c.start === s.start)),
  ))
    support(r, 'crossing', r.id, r.evidence)
  for (const r of clips(crossings)) support(r, 'crossing', r.bridge, r.evidence)
  for (const r of visible) support(r, 'visible', r.building, r.evidence)
  for (const r of modeled) support(r, 'sightEstimate', r.building, r.evidence)
  for (const b of buildings) {
    for (const seq of b.near) {
      if (observed.has('height'))
        support(visits[seq], 'height', b.height, b.estimate ? 'height/' + b.id : 'height')
      support(visits[seq], 'near', b.id, 'near')
      for (const p of placesIn(b)) support(visits[seq], 'place', p.id, 'place')
    }
  }
  batch(
    evidence,
    `MATCH (s:RoadSection {seq:r.seq}), (o:Observation {id:r.observation})
    CREATE (s)-[:SUPPORTED_BY {field:r.field, value:r.value, way:r.way, start:r.start, end:r.end}]->(o)`,
  )
  batch(
    materials,
    `MATCH (s:RoadSection {seq:r.seq})
    CREATE (s)-[:HAS_SURFACE {start:r.start, end:r.end, evidence:r.evidence, way:r.way}]->(:RoadMaterial {kind:r.surface})`,
  )
  const unique = (rows, field) => [...new Set(rows.map((r) => r[field]))].map((key) => ({ key }))
  batch(unique(cover, 'id'), 'CREATE (:Forest {key:r.key})')
  batch(
    cover,
    `MATCH (s:RoadSection {seq:r.seq}), (f:Forest {key:r.id})
    CREATE (s)-[:SURROUNDED_BY {start:r.start,end:r.end,evidence:r.evidence,
      side:r.side,density:r.density,valid:r.valid,medianM:r.medianM,p90M:r.p90M}]->(f)`,
  )
  batch(
    facts.forests.filter((f) => Number.isFinite(f.minimumHeight)).map(inMetres),
    `
    MATCH (f:Forest {key:r.id}), (o:Observation {id:r.evidence})
    CREATE (f)-[:HAS_CANOPY_HEIGHT]->(:Measurement {minimumM:r.minimumHeight,unit:'m',
      side:r.side,medianM:r.medianM,p90M:r.p90M,
      start:r.start, end:r.end})-[:SUPPORTED_BY]->(o)`,
  )

  batch(
    buildings.map((b) => ({ key: b.id, height: b.height })),
    'CREATE (:Building {key:r.key, height:r.height})',
  )
  const nearby = buildings.flatMap((b) =>
    b.near.map((seq, i) => ({
      seq,
      building: b.id,
      distanceM: b.distances?.[i] ?? null,
    })),
  )
  batch(
    nearby,
    `MATCH (s:RoadSection {seq:r.seq}), (b:Building {key:r.building})
    CREATE (s)-[:PASSES_NEAR {distanceM:r.distanceM,evidence:'near'}]->(b)`,
  )
  batch(
    buildings.flatMap((b) => placesIn(b).map((p) => ({ ...p, building: b.id }))),
    `
    MATCH (b:Building {key:r.building})
    CREATE (b)-[:CONTAINS {evidence:'place'}]->(:Place {key:r.id,name:r.name,category:r.category})`,
  )

  // A nearby POI, a planar intersection or an incomplete sight line cannot
  // authorize a directional cue. Only independently confirmed facts qualify.
  batch(
    facts.parts.filter(eligible),
    `MATCH (b:Building {key:r.building})
    CREATE (b)-[:HAS_PART {evidence:r.evidence}]->(:BuildingPart {key:r.id})`,
  )
  // A structure remains one physical object when multiple sections or
  // repeated visits touch it. Connections here never feed the route planner.
  const decks = structures.filter((s) => s.kind === 'bridge')
  batch(
    unique([...crossings, ...decks.map((s) => ({ bridge: s.id }))], 'bridge'),
    'CREATE (:Bridge {key:r.key})',
  )
  for (const label of ['Tunnel', 'Ford', 'Culvert', 'Bridge']) {
    const rows = structures.filter(
      (s) =>
        s.kind === label.toLowerCase() && !crossings.some((c) => c.bridge === s.id && c.start === s.start),
    )
    if (!rows.length) continue
    if (label !== 'Bridge') batch(unique(rows, 'id'), 'CREATE (:' + label + ' {key:r.key})')
    batch(
      rows.flatMap((s) => visits.filter((v) => overlap(s, v)).map((v) => ({ ...s, seq: v.seq }))),
      'MATCH (v:RoadSection {seq:r.seq}), (b:' +
        label +
        ' {key:r.id}) CREATE (v)-[:CROSSES {start:r.start,end:r.end,evidence:r.evidence}]->(b)',
    )
  }
  const flyovers = decks.filter((s) => s.lower && !s.lower.startsWith('TRON_EAU'))
  batch(unique(flyovers, 'lower'), 'CREATE (:LowerRoad {key:r.key})')
  batch(
    flyovers,
    'MATCH (b:Bridge {key:r.id}), (l:LowerRoad {key:r.lower}) CREATE (b)-[:CROSSES {start:r.start,end:r.end,evidence:r.evidence}]->(l)',
  )
  batch(unique(crossings, 'water'), 'CREATE (:Water {key:r.key})')
  batch(
    crossings,
    `MATCH (b:Bridge {key:r.bridge}), (w:Water {key:r.water})
    CREATE (b)-[:CROSSES {visit:r.visit,evidence:r.evidence}]->(w)`,
  )
  batch(
    crossings.flatMap((c) => visits.filter((s) => overlap(c, s)).map((s) => ({ ...c, seq: s.seq }))),
    `
    MATCH (s:RoadSection {seq:r.seq}), (b:Bridge {key:r.bridge})
    CREATE (s)-[:CROSSES {start:r.start,end:r.end,visit:r.visit,evidence:r.evidence}]->(b)`,
  )
  batch(
    bridgeViews.flatMap((v) => visits.filter((s) => overlap(v, s)).map((s) => ({ ...v, seq: s.seq }))),
    `MATCH (s:RoadSection {seq:r.seq}), (b:Bridge {key:r.bridge})
      CREATE (b)-[:VISIBLE_FROM {start:r.start,end:r.end,evidence:r.evidence}]->(s)`,
  )
  batch(
    visible,
    `
    MATCH (s:RoadSection {seq:r.seq}), (b:Building {key:r.building})
    CREATE (b)-[:VISIBLE_FROM {start:r.start,end:r.end,evidence:r.evidence}]->(s)`,
  )

  batch(
    tests.map((t) => ({ ...t, state: t.state ?? 'visible', revision })),
    `MATCH (s:RoadSection {seq:r.seq}), (b:Building {key:r.building})
    CREATE (b)-[:SIGHT_TEST {start:r.start,end:r.end,revision:r.revision,state:r.state,method:r.method,
      blocker:r.blocker,occurrence:r.occurrence,reason:r.reason,evidence:r.evidence}]->(s)`,
  )
  batch(
    outlooks,
    `MATCH (s:RoadSection {seq:r.seq})
    CREATE (s)-[:LOOKS_TOWARD {start:r.start,end:r.end,confirmed:r.confirmed,evidence:r.evidence}]->
    (:ViewSector {key:r.id,method:r.method,occurrence:r.occurrence})`,
  )
  const geographic = geographicQueries(query, length)
  const sections = query(`MATCH (:Stage)-[:CONTAINS]->(r:RoadSection)
    RETURN r.seq AS seq, r.key AS key, r.start AS start, r.end AS end, r.width AS width,
           r.left AS left, r.right AS right, r.shoulder AS shoulder, r.bank AS bank,
           r.cover AS cover, r.validCover AS validCover, r.way AS way, r.widthEvidence AS widthEvidence, r.visit AS visit, r.sourceKey AS sourceKey,
           r.sourceStart AS sourceStart, r.sourceEnd AS sourceEnd ORDER BY seq`)
  if (sections.length !== visits.length) throw new Error('Incomplete geographic section chain.')
  const places = geographic.landmarks()
  const named = new Map()
  for (const p of places) {
    const key = p.place
    if (!named.has(key)) named.set(key, { ...p, id: p.building })
    const landmark = named.get(key)
    landmark.end = p.end
    if (p.distanceM !== null && (landmark.distanceM === null || p.distanceM < landmark.distanceM))
      landmark.distanceM = p.distanceM
  }
  const surfaces = query(`MATCH (s:RoadSection)-[r:HAS_SURFACE]->(m:RoadMaterial)
    RETURN r.start AS start, r.end AS end, m.kind AS surface, r.evidence AS evidence,
      r.way AS way, s.seq AS seq ORDER BY start`)
  const objects = query('MATCH (b:Building) RETURN b.key AS id ORDER BY id')
  const keyed = new Map(buildings.map((b) => [b.id, b]))
  const meshes = objects.map((b) => keyed.get(b.id))
  const forests = geographic.forests()
  const forestMetres = geographic.forestMetres()
  const known = interiorMetres(
    [...forests, ...sections.filter((s) => s.cover !== 'unknown')].map((s) => ({
      route: 'stage',
      part: 0,
      kind: 'inside',
      startM: s.start,
      endM: s.end,
    })),
  )
  const geography = {
    ...pilot,
    revision,
    branches: facts.branches ?? [],
    infrastructure,
    campCover: facts.campCover,
    placements: infrastructure.length
      ? query(`MATCH (s:RoadSection)-[r:NEAR_INFRASTRUCTURE]->(f:Infrastructure)
      RETURN f.key AS id,s.seq AS seq,r.at AS at,r.offset AS offset,r.distance AS distance,
        r.vertex AS vertex,r.ambiguous AS ambiguous,f.held AS held ORDER BY at,id`)
      : [],
    widthMatches: surveys.length
      ? query(`MATCH (s:RoadSection)-[r:MATCHED_WIDTH]->(w:SurveyRoad)
      RETURN s.seq AS seq,r.way AS way,r.low AS low,r.high AS high,r.width AS width,r.residual AS residual,
        w.key AS id,w.release AS survey ORDER BY seq,low`)
      : [],
    roadside: query(`MATCH (s:RoadSection)-[r:BORDERS]->(f:RoadsideFeature)
      RETURN s.seq AS seq, f.key AS id, f.kind AS kind, f.level AS level, r.start AS start, r.end AS end ORDER BY start, id`),
    sections,
    surfaces,
    coverage: materialCoverage(surfaces, facts.observations),
    buildings: meshes,
    masks: meshes.map((b) => b.ring),
    landmarks: [...named.values()],
    places,
    forests,
    forestMetres,
    coverMetres: {
      forest: forestMetres,
      open: Math.max(0, known - forestMetres),
      unknown: Math.max(0, facts.length - known),
    },
    crossings: geographic.crossings(),
    structures,
    cues: geographic.visible(),
    bridgeViews: query(`MATCH (b:Bridge)-[v:VISIBLE_FROM]->(:RoadSection)
      RETURN DISTINCT b.key AS bridge, v.start AS start, v.end AS end, v.evidence AS evidence ORDER BY start, bridge`),
    sightLines: query(`MATCH (b:Building)-[v:SIGHT_TEST]->(s:RoadSection)
      RETURN b.key AS building,s.seq AS seq,v.start AS start,v.end AS end,v.state AS state,v.reason AS reason,
        v.occurrence AS occurrence,v.method AS method,v.blocker AS blocker,v.revision AS revision ORDER BY start,building`),
    outlooks: query(`MATCH (s:RoadSection)-[r:LOOKS_TOWARD]->(v:ViewSector)
      RETURN v.key AS id,s.seq AS seq,r.start AS start,r.end AS end,r.confirmed AS confirmed,
        r.evidence AS evidence,v.method AS method,v.occurrence AS occurrence ORDER BY start,id`),
    estimates: query(`MATCH (s:RoadSection)-[e:SUPPORTED_BY]->(:Observation)
      WHERE e.field = 'sightEstimate'
      RETURN e.start AS start, e.end AS end, e.value AS building ORDER BY start, building`),
    parts: query(`MATCH (b:Building)-[r:HAS_PART]->(p:BuildingPart)
      RETURN b.key AS building, p.key AS part, r.evidence AS evidence ORDER BY building, part`),
  }
  return { geography, geographic }
}
