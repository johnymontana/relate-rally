import { requestedGoals, drivingGoals, landscapeGoals, scoreGoals, orderGoals, outlookGoal } from './goals.js'
import { shortlist } from './alternatives.js'
// These statements run in the embedded Relate WASM engine. The line property
// is a flat lon/lat list because graph properties cannot contain nested lists.
import { approaches } from '../geo/branches.js'
import { evidenceWeight } from '../materials.js'
import { RelateDb } from '@relate/relate-wasm'
import { distance } from '../geo/presets.js'
import { drape } from '../geo/index.js'
import { measure, paceNotes } from './course.js'

const MIN = 300,
  MAX = 8000
const options = {
  elevation: ['any', 'flat', 'uphill', 'downhill', 'rolling'],
  surface: ['any', 'asphalt', 'gravel', 'dirt'],
  difficulty: ['any', 'easy', 'moderate', 'hard'],
}
export function coursePreferences(input = {}) {
  const distance = Number(input.distance ?? 0)
  if (!(distance === 0 || (distance >= MIN && distance <= MAX))) {
    throw new Error('Choose a target distance between 300 m and 8 km.')
  }
  const prefs = { distance }
  for (const [key, values] of Object.entries(options)) {
    const value = input[key] ?? 'any'
    if (!values.includes(value)) throw new Error('Invalid course preference: ' + key)
    prefs[key] = value
  }
  return prefs
}

// Give every road a positive cost. For uphill and downhill, favor relief
// here and choose the actual direction when ranking the two orientations.
// A junction index supports the lookups across bounded batches of roads.
const LOAD = `
  UNWIND $edges AS e
  MATCH (a:Junction {id:e.a})
  MATCH (b:Junction {id:e.b})
  WITH a, b, e,
    1.0 * (e.climb + e.descent) / e.meters AS grade,
    1.0 * e.curve / e.meters AS curvature
  CREATE (a)-[r:ROAD]->(b) SET r = e
  SET r.cost = e.meters *
    (CASE WHEN $surface = 'any' OR e.surface = $surface THEN 1.0 ELSE 6.0 END) *
    (CASE WHEN $elevation = 'flat' THEN 1.0 + 12.0 * grade
          WHEN $elevation <> 'any' THEN 1.0 / (1.0 + 5.0 * grade) ELSE 1.0 END) *
    (CASE WHEN $difficulty = 'easy' THEN 1.0 + curvature
          WHEN $difficulty = 'hard' THEN 1.0 / (1.0 + curvature)
          WHEN $difficulty = 'moderate' THEN 1.0 + 0.4 * abs(curvature - 0.4)
          ELSE 1.0 END)
`

// One relationship per physical link. Traverse in either direction, as
// these are closed rally stages. No caller-supplied Cypher or identifiers.
const PATHS = `
  UNWIND $pairs AS pair
  MATCH (a:Junction {id:pair.a})
  MATCH (b:Junction {id:pair.b})
  CALL apoc.algo.dijkstra(a,b,'ROAD','cost') YIELD path, weight
  RETURN [j IN nodes(path) | j.id] AS vertices,
         [r IN relationships(path) | r.id] AS links
`

// Read back the geometry and surface of the winning links from Relate.
// Restore traversal order and direction with the IDs returned by PATHS.
const GEOMETRY = `
  MATCH (a:Junction)-[r:ROAD]->(b:Junction) WHERE r.id IN $links
  RETURN r.id AS id, a.id AS a, b.id AS b, r.line AS coords,
         r.startFraction AS startFraction, r.endFraction AS endFraction, r.meters AS meters,
         r.carriageway AS carriageway,r.widthTag AS widthTag,r.rawWidth AS rawWidth,r.shoulder AS shoulder,
         r.surfaceClass AS surfaceClass,r.rawSurface AS rawSurface,r.roadClass AS roadClass,r.tracktype AS tracktype,r.surfaceEvidence AS surfaceEvidence,
         r.wayId AS wayId, r.name AS name, r.surface AS surface, r.inferredSurface AS inferredSurface
`

// Compare complete, driveable routes. Use the sampled profile, including
// junction turns and the fractional finish link. Surface mix is weighted
// by actual distance and difficulty by the severity of the game's pace calls.
const RANK = `
  UNWIND $courses AS c
  WITH c, 1.0 * (c.climb - c.descent) / c.meters AS slope,
    1.0 * (c.climb + c.descent) / c.meters AS relief,
    c.bendUnits * 1000.0 / c.meters AS demand,
    CASE WHEN $surface = 'any' THEN 1.0
         WHEN $surface = 'gravel' THEN c.gravel
         WHEN $surface = 'dirt' THEN c.dirt ELSE c.asphalt END AS share
  WHERE c.meters >= 300 AND c.meters <= 8000.001
  WITH c, share, slope, relief, demand,
    CASE WHEN slope >= 0.02 THEN 'uphill' WHEN slope <= -0.02 THEN 'downhill'
         WHEN relief < 0.025 THEN 'flat' ELSE 'rolling' END AS profile,
    CASE WHEN demand < 3.0 THEN 'easy' WHEN demand < 8.0 THEN 'moderate'
         ELSE 'hard' END AS difficulty
  WITH c, profile, difficulty,
    CASE WHEN $distance > 0 THEN 4.0 * abs(c.meters - $distance) / $distance
         ELSE 1.0 - c.meters / 8000.0 END AS distanceLoss,
    CASE WHEN $elevation = 'any' THEN 0.0 ELSE
      (CASE WHEN profile = $elevation THEN 0.0 ELSE 1.25 END) +
      (CASE WHEN $elevation = 'flat' THEN 5.0 * relief
            WHEN $elevation = 'uphill' THEN -3.0 * slope
            WHEN $elevation = 'downhill' THEN 3.0 * slope
            ELSE 2.0 * abs(slope) - 1.5 * relief END) END AS elevationLoss,
    CASE WHEN $surface = 'any' THEN 0.0
         WHEN $distance > 0 AND c.meters <= $distance THEN 2.8 * (1.0 - share * c.meters / $distance)
         ELSE 2.8 * (1.0 - share) END AS surfaceLoss,
    CASE WHEN $difficulty = 'any' THEN 0.0 ELSE
      (CASE WHEN difficulty = $difficulty THEN 0.0 ELSE 1.25 END) +
      (CASE WHEN $difficulty = 'easy' THEN 0.6 * demand / (5.0 + demand)
            WHEN $difficulty = 'hard' THEN 3.0 / (5.0 + demand)
            ELSE 0.6 * abs(demand - 5.0) / (5.0 + abs(demand - 5.0)) END) END AS cornerLoss
  RETURN c.id AS id, profile, difficulty, distanceLoss, elevationLoss, surfaceLoss, cornerLoss,
    distanceLoss + elevationLoss + surfaceLoss + cornerLoss AS loss, c.confidence AS confidence
  ORDER BY loss, confidence DESC, id
`

// Sample endpoints, not paths. Union-find prevents wasting bounded query
// slots testing disconnected endpoints. Relate performs every traversal.
function endpointPairs({ nodes, edges }, prefs) {
  const roots = nodes.map((n) => n.id)
  const degree = new Uint32Array(nodes.length)
  const preferred = new Set()
  function root(n) {
    while (roots[n] !== n) {
      roots[n] = roots[roots[n]]
      n = roots[n]
    }
    return n
  }
  for (const { a, b, surface } of edges) {
    roots[root(a)] = root(b)
    degree[a]++
    degree[b]++
    if (surface === prefs.surface) {
      preferred.add(a)
      preferred.add(b)
    }
  }
  const groups = new Map()
  for (const node of nodes) {
    const id = root(node.id)
    if (!groups.has(id)) groups.set(id, { points: [], meters: 0, preferred: 0 })
    const g = groups.get(id)
    g.points.push(node)
    if (preferred.has(node.id)) g.preferred++
  }
  for (const e of edges) groups.get(root(e.a)).meters += e.meters
  const viable = [...groups.values()]
    .filter((g) => g.meters >= MIN && g.points.length > 1)
    .sort((a, b) => Number(b.preferred > 0) - Number(a.preferred > 0) || b.meters - a.meters)
  const pairs = new Map()
  function pair(a, b) {
    if (a.id === b.id) return
    const key = Math.min(a.id, b.id) + ':' + Math.max(a.id, b.id)
    pairs.set(key, { a: a.id, b: b.id })
  }
  // Small components receive exhaustive coverage when they fit the budget.
  // For denser maps choose geographic extremes, dead ends, highs/lows,
  // preferred surfaces and reproducible samples throughout each component.
  const limit = Math.max(48, Math.min(224, Math.floor(500000 / nodes.length)))
  let seed = 93712
  function pick(list) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return list[Math.floor((seed / 4294967296) * list.length)]
  }
  const pool = []
  for (const { points, meters, preferred: count } of viable) {
    if (pairs.size >= limit) break
    const ends = points.filter((p) => degree[p.id] === 1)
    const desired = points.filter((p) => preferred.has(p.id))
    function extremes(key) {
      let first = points[0],
        last = first
      for (const p of points) {
        if (p[key] < first[key]) first = p
        if (p[key] > last[key]) last = p
      }
      pair(first, last)
    }
    extremes('elevation')
    extremes('lon')
    extremes('lat')
    pair(points[0], points.at(-1))
    if (desired.length > 1) pair(desired[0], desired.at(-1))
    const weight = Math.ceil(Math.sqrt(meters / 300)) * (count ? 2 : 1)
    const group = { points, ends, desired }
    for (let i = 0; i < weight; i++) pool.push(group)
  }
  if (!pool.length) return []
  if (viable.reduce((n, g) => n + (g.points.length * (g.points.length - 1)) / 2, 0) <= limit) {
    for (const { points } of viable)
      for (let i = 0; i < points.length; i++) for (let j = 0; j < i; j++) pair(points[j], points[i])
  } else {
    for (let i = 0; i < limit * 5 && pairs.size < limit; i++) {
      const { points, ends, desired } = pick(pool)
      const from = desired.length && i % 3 === 0 ? desired : ends.length && i % 3 === 1 ? ends : points
      const to = desired.length > 1 && i % 3 === 0 ? desired : ends.length && i % 2 === 1 ? ends : points
      pair(pick(from), pick(to))
    }
  }
  return [...pairs.values()]
}

// Deflection in degrees within a link is a cheap edge-level proxy. The
// final difficulty comes from full-route pace notes across link boundaries.
function deflection(line) {
  let angle = 0,
    previous
  for (let i = 1; i < line.length; i++) {
    const [lon, lat] = line[i - 1],
      [x, y] = line[i]
    const direction = Math.atan2(y - lat, (x - lon) * Math.cos((lat * Math.PI) / 180))
    if (previous !== undefined)
      angle += Math.abs(Math.atan2(Math.sin(direction - previous), Math.cos(direction - previous)))
    previous = direction
  }
  return (angle * 180) / Math.PI
}

function trace(path, edges, cap, ways, visits) {
  const line = [],
    spans = [],
    names = new Map(),
    surfaces = { asphalt: 0, gravel: 0, dirt: 0 },
    supported = { asphalt: 0, gravel: 0, dirt: 0 }
  let meters = 0,
    inferred = 0,
    used = 0
  for (let i = 0; i < path.links.length && meters < cap; i++) {
    const edge = edges[path.links[i]]
    const from = path.vertices[i],
      to = path.vertices[i + 1]
    const forward = edge && edge.a === from && edge.b === to
    if (!forward && !(edge && edge.b === from && edge.a === to)) {
      throw new Error('Discontinuous path returned by Relate.')
    }
    used++
    const points = forward ? edge.line : edge.line.slice().reverse()
    if (!i) line.push(points[0])
    const start = meters,
      first = line.length - 1
    for (let j = 1; j < points.length; j++) {
      const a = points[j - 1],
        b = points[j]
      const step = distance(a, b)
      if (meters + step > cap) {
        const t = (cap - meters) / step
        if (t > 0) line.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
        meters = cap
        break
      }
      meters += step
      line.push(b)
    }
    const span = meters - start
    if (span > 0) {
      // Retain the winning traversal only. A way can occur more than once.
      if (ways) {
        const low = edge.startFraction ?? 0,
          high = edge.endFraction ?? 1
        const from = forward ? low : high,
          to = forward ? high : low
        const fraction = Math.min(1, span / edge.meters)
        visits.push({
          link: edge.id,
          way: edge.wayId ?? null,
          first,
          last: line.length - 1,
          from,
          to: fraction > 1 - 1e-12 ? to : from + (to - from) * fraction,
          planarStart: start,
          planarEnd: meters,
          surface: edge.surface,
          inferred: !!edge.inferredSurface,
          surfaceEvidence: edge.surfaceEvidence ?? (edge.inferredSurface ? 'inferred' : 'mapped'),
          surfaceClass:
            edge.surfaceClass ??
            (edge.inferredSurface ? 'unknown' : edge.surface === 'asphalt' ? 'paved' : 'unpaved'),
          ...(edge.carriageway != null && {
            carriageway: edge.carriageway,
            widthTag: edge.widthTag,
            rawWidth: edge.rawWidth,
            shoulder: edge.shoulder,
          }),
          rawSurface: edge.rawSurface,
          roadClass: edge.roadClass,
          tracktype: edge.tracktype,
        })
        if (ways.at(-1) && ways.at(-1).id === edge.wayId) ways.at(-1).end = meters
        else ways.push({ id: edge.wayId, end: meters, inferred: Boolean(edge.inferredSurface) })
      }
      if (spans.at(-1)?.surface === edge.surface) spans.at(-1).end = meters
      else spans.push({ surface: edge.surface, end: meters })
    }
    surfaces[edge.surface] += span
    supported[edge.surface] += span * evidenceWeight(edge)
    if (edge.inferredSurface) inferred += span
    names.set(edge.name, (names.get(edge.name) ?? 0) + span)
  }
  const dominant = (entries) => entries.sort((a, b) => b[1] - a[1])[0][0]
  const name = dominant([...names]),
    surface = dominant(Object.entries(surfaces))
  for (const k of Object.keys(surfaces)) {
    surfaces[k] /= meters
    supported[k] /= meters
  }
  const surfaceSpans = spans.map(({ surface, end }) => ({ surface, end: end / meters }))
  return { line, meters, name, surface, surfaces, surfaceSpans, supported, used, inferred: inferred / meters }
}

function metrics(route, keys, realHeight) {
  const [lon, lat] = route[0],
    sx = 111320 * Math.cos((lat * Math.PI) / 180)
  let climb = 0,
    descent = 0
  const points = route.map(([x, y, h], i) => {
    const rise = i ? h - route[i - 1][2] : 0
    if (rise > 0) climb += rise
    else descent -= rise
    return { x: (x - lon) * sx, y: h, z: (lat - y) * 111132 }
  })
  const samples = measure(points)
  const notes = paceNotes(samples)
  let bendUnits = 0
  for (const n of notes) if (n.grade) bendUnits += [0, 4, 2.8, 1.6, 1, 0.45, 0.15][n.grade]
  return {
    climb,
    descent,
    bendUnits,
    goals: keys.length ? drivingGoals(keys, samples, notes, realHeight) : null,
  }
}

export function planCourse(network, terrain, input = {}, onProgress = () => {}) {
  const prefs = coursePreferences(input)
  const keys = requestedGoals(input.goals)
  const goalsById = []
  const { nodes, edges } = network
  if (!edges.length) return null
  const db = new RelateDb()
  function query(statement, params) {
    const result = JSON.parse(db.execute(statement, params ? JSON.stringify(params) : null))
    if (result.error) throw new Error('Relate: ' + result.error)
    return result.rows
  }
  try {
    db.setStatementTimeout(15000)
    onProgress('Loading ' + edges.length.toLocaleString() + ' road links into Relate')
    query('UNWIND $nodes AS n CREATE (j:Junction) SET j = n', { nodes })
    query('CREATE INDEX junction FOR (j:Junction) ON (j.id)')
    const batchSize = 1500
    for (let k = 0; k < edges.length; k += batchSize) {
      const batch = edges.slice(k, k + batchSize)
      query(LOAD, {
        ...prefs,
        edges: batch.map((e) => ({ ...e, line: e.line.flat(), curve: deflection(e.line) })),
      })
      if (edges.length > batchSize)
        onProgress(
          'Relate · ' +
            (k + batch.length).toLocaleString() +
            ' of ' +
            edges.length.toLocaleString() +
            ' links',
        )
    }
    const [{ junctions }] = query('MATCH (j:Junction) RETURN count(j) AS junctions')
    const [{ count }] = query('MATCH ()-[r:ROAD]->() RETURN count(r) AS count')
    if (count !== edges.length || junctions !== nodes.length)
      throw new Error('Relate could not load the complete road network.')
    const pinned = !!network.steps?.length
    const pairs = pinned ? [] : endpointPairs(network, prefs)
    // Never cut off a required stop to satisfy a preference.
    const cap = pinned ? Infinity : prefs.distance || MAX
    const lockedMetres = (network.locked ?? []).reduce((m, id) => m + edges[id].meters, 0)
    function orderedPath(weight) {
      const vertices = [network.steps[0].vertex],
        links = []
      for (let i = 1; i < network.steps.length; i++) {
        const step = network.steps[i],
          a = vertices.at(-1),
          b = step.vertex
        if (a !== b) {
          const [leg] = query(PATHS.replace("'cost'", "'" + weight + "'"), { pairs: [{ a, b }] })
          if (!leg?.links?.length || leg.vertices[0] !== a || leg.vertices.at(-1) !== b)
            throw Error(
              'Leg ' + i + ' cannot reach stop ' + (i + 1) + '. Move the stop or remove an exclusion.',
            )
          vertices.push(...leg.vertices.slice(1))
          links.push(...leg.links)
        }
        if (step.links) {
          links.push(...step.links)
          vertices.push(...step.vertices.slice(1))
        }
      }
      return { links, vertices }
    }
    const courses = [],
      paths = [],
      seen = new Set()
    function scorePaths(result) {
      for (const { links, vertices } of result) {
        for (let direction = 0; direction < (pinned ? 1 : 2); direction++) {
          const path = direction
            ? { links: links.slice().reverse(), vertices: vertices.slice().reverse() }
            : { links, vertices }
          if (pinned && (!links.length || links.reduce((sum, id) => sum + edges[id].meters, 0) > MAX + 0.001))
            continue
          const { line, meters, surfaces, supported, used } = trace(path, edges, cap)
          if (meters < MIN) continue
          // Different destinations can share the entire prefix up to the
          // requested finish distance. Score that exact route just once.
          const prefix = path.links.slice(0, used)
          const key = path.vertices[0] + ':' + prefix.join(',')
          if (seen.has(key)) continue
          seen.add(key)
          const { goals, ...stats } = metrics(drape(line, terrain), keys, !terrain.fictional)
          if (goals) goalsById.push(goals)
          courses.push({
            id: courses.length,
            meters,
            ...surfaces,
            confidence: supported[prefs.surface] ?? 0,
            ...stats,
          })
          paths.push({ vertices: path.vertices.slice(0, used + 1), links: prefix })
        }
      }
    }
    for (let i = 0; i < pairs.length; i += 40) {
      onProgress('Routing in Relate · ' + Math.round((100 * i) / pairs.length) + '%')
      const result = query(PATHS, { pairs: pairs.slice(i, i + 40) })
      scorePaths(result)
    }
    if (pinned) {
      onProgress('Routing pinned legs in order')
      const preferred = orderedPath('cost')
      scorePaths([preferred])
      if (!courses.length) scorePaths([orderedPath('meters')])
      if (!courses.length)
        throw Error('Pinned route must be 300 m to 8 km. Move a stop or change a locked road.')
    }
    if (!courses.length) return null
    onProgress('Comparing ' + courses.length + ' routes in Cypher')
    const [winner] = query(RANK + ' LIMIT 1', { ...prefs, courses })
    if (!winner) return null
    const compare = input.compare === true || keys.length > 0
    let options
    if (compare) {
      // Explore the original endpoints again without changing the cost
      // used for normal routing or the loss used to select the first choice.
      const best = paths[winner.id]
      const stops = [{ a: best.vertices[0], b: best.vertices.at(-1) }]
      const penalized = new Set(best.links)
      for (let i = 0; i < 2; i++) {
        query(`MATCH ()-[r:ROAD]->() SET r.explore = r.cost * CASE WHEN r.id IN $used THEN 12 ELSE 1 END`, {
          used: [...penalized],
        })
        const alternatives = pinned
          ? [orderedPath('explore')]
          : query(PATHS.replace("'cost'", "'explore'"), { pairs: stops })
        const before = penalized.size
        for (const path of alternatives) for (const link of path.links) penalized.add(link)
        if (penalized.size === before) break
        scorePaths(alternatives)
      }
      const ranked = query(RANK, { ...prefs, courses })
      const ordered = [winner, ...ranked.filter((r) => r.id !== winner.id)]
      let candidates = ordered
      if (keys.length) {
        // Shape goals use the whole existing pool. Sample side evidence on
        // a bounded group of finalists before deduplicating physical roads.
        const shape = ranked.map((r) => scoreGoals(r, goalsById[r.id])).sort(orderGoals)
        const landscape = keys.includes('forest') || keys.includes('villages')
        let eligible = ordered
        if (landscape) {
          const keep = new Set(shape.slice(0, 16).map((r) => r.id))
          for (const list of [ordered, shape]) {
            for (const { score } of shortlist(list, paths, courses, edges)) keep.add(score.id)
          }
          eligible = ordered.filter((r) => keep.has(r.id))
          for (const r of eligible) {
            const { line } = trace(paths[r.id], edges, cap)
            Object.assign(goalsById[r.id], landscapeGoals(keys, drape(line, terrain), input.landscape))
          }
        }
        // Unknown or deferred evidence adds no bonus. Keep the usual A
        // when every requested preference is unresolved.
        const scored = eligible.map((r) => {
          const g = goalsById[r.id]
          if (keys.includes('scenic')) g.scenic = outlookGoal(courses[r.id].meters)
          return scoreGoals(r, g)
        })
        if (scored.some((r) => r.loss !== r.base)) {
          candidates = scored.sort(orderGoals)
        } else candidates = scored
      }
      options = shortlist(candidates, paths, courses, edges)
    }
    function finish(score, shared, index) {
      const { id, profile, difficulty, distanceLoss, elevationLoss, surfaceLoss, cornerLoss, loss } = score
      const { climb, descent } = courses[id]
      const path = paths[id]
      const selected = []
      for (const { coords, ...edge } of query(GEOMETRY, { links: path.links })) {
        const line = []
        for (let j = 0; j < coords.length; j += 2) line.push([coords[j], coords[j + 1]])
        selected[edge.id] = { ...edge, line }
      }
      const ways = [],
        visits = [],
        vertices = []
      const { line, meters, name, surface, surfaces, surfaceSpans, inferred } = trace(
        path,
        selected,
        cap,
        ways,
        visits,
      )
      const route = drape(line, terrain, vertices)
      for (const v of visits) {
        v.first = vertices[v.first]
        v.last = vertices[v.last]
      }
      return {
        route,
        ...(network.recipe && { recipe: network.recipe, lockedMetres }),
        ...(compare && {
          selection: {
            index,
            total: options.length,
            id,
            loss,
            distanceLoss,
            elevationLoss,
            surfaceLoss,
            cornerLoss,
            shared,
            ...(keys.length && { goals: score.goals, base: score.base }),
          },
        }),
        branches: approaches(network, path, visits),
        visits,
        ways,
        length: meters,
        name,
        surface,
        surfaceSpans,
        preferences: prefs,
        network: { nodes: junctions, edges: count, candidates: courses.length },
        match: { elevation: profile, difficulty, surfaces, climb, descent, inferred },
      }
    }
    if (!compare) return finish(winner)
    const [primary, ...alternatives] = options.map(({ score, shared }, index) => finish(score, shared, index))
    return { ...primary, alternatives }
  } finally {
    db.free()
  }
}
