import { schedule } from './context.js'
import { comparisonKey, recordSetup } from './revision.js'
import { courseFacts, validateFacts } from './facts.js'
import { stageGeography } from './geography.js'
import { RelateDb } from '@relate/relate-wasm'
import { measure, paceNotes } from './course.js'
import { saveRecord } from './storage.js'
import { telemetry, analyseRun } from './telemetry.js'

// The active stage owns its database. Throwing during construction drops the
// entire partial graph. Replaying a stage can reuse the same open handle.
export function openStage(
  { id, name, surface, points, surfaceSpans, pilot, facts, manifest, context },
  previous,
  settings,
) {
  if (!id) throw new Error('A stage needs an ID.')
  const samples = measure(points)
  const notes = paceNotes(samples)
  const comparison = comparisonKey(id, manifest, settings)
  const handlingV2 = !!settings?.handlingV2
  const lengthM = samples.at(-1).meters
  const sections = surfaceSpans?.length ? surfaceSpans : [{ surface, end: 1 }]
  if (!facts && pilot?.version === 1 && pilot.sections?.length)
    facts = courseFacts({ id, surface, surfaceSpans: sections, length: lengthM }, { points, alt: 0 }, pilot)
  if (facts) validateFacts(facts, id, lengthM, sections)
  let db = new RelateDb()

  function query(cypher, params) {
    if (!db) throw new Error('Stage closed.')
    const result = JSON.parse(db.execute(cypher, params ? JSON.stringify(params) : null))
    if (result.error) throw new Error(result.error)
    return result.rows
  }
  function close() {
    db?.free()
    db = null
  }

  let attempt = 0
  function addRun({ seconds, splits, date }, number = 0) {
    query(
      `MATCH (s:Stage)
      CREATE (r:Run {seconds:$seconds, date:$date, attempt:$number})-[:ON]->(s)
      WITH s,r MATCH (s)-[:SPLIT]->(g)
      WHERE $times[g.sector-1] IS NOT NULL
      CREATE (r)-[:PASSED {elapsed:$times[g.sector-1]}]->(g)`,
      { seconds, times: splits ?? [], date, number },
    )
  }
  function fastest() {
    const row = query(`MATCH (r:Run)-[:ON]->(:Stage)
      WITH r ORDER BY r.seconds, r.date LIMIT 1
      OPTIONAL MATCH (r)-[p:PASSED]->(g)
      WITH r, p, g ORDER BY g.sector
      RETURN r.seconds AS seconds, collect(p.elapsed) AS splits`)[0]
    if (row && !row.splits.length) row.splits = null
    return row
  }

  try {
    query(
      `CREATE (s:Stage {id:$id, name:$name, surface:$surface})
      WITH s UNWIND $samples AS sample CREATE (p:Point) SET p = sample
      WITH s, collect(p) AS ps
      WITH s, ps, head(ps) AS firstPoint, last(ps) AS lastPoint
      CREATE (s)-[:START]->(firstPoint), (s)-[:FINISH]->(lastPoint)
      WITH ps UNWIND range(1, size(ps)-1) AS i
      WITH ps[i-1] AS a, ps[i] AS b CREATE (a)-[:NEXT]->(b)`,
      { id, name, surface, samples },
    )

    query(
      `MATCH (s:Stage)
      UNWIND $notes AS call
      MATCH (p:Point {seq:call.seq})
      CREATE (s)-[:CALLS {start:call.from}]->(:Note {direction:call.direction, grade:call.grade})-[:AT]->(p)`,
      { notes },
    )

    // Recover the actual path from its graph endpoints, not from the input.
    const [{ route, length }] = query(`MATCH (s:Stage)-[:START]->(a), (s)-[:FINISH]->(b)
      MATCH p = ANY SHORTEST (a)-[:NEXT]->+(b)
      RETURN [v IN nodes(p) | {x:v.x, y:v.y, z:v.z}] AS route, b.meters AS length`)
    if (route.length !== points.length) throw new Error('Incomplete stage in Relate.')

    query(`MATCH (s:Stage)-[:FINISH]->(b)
      UNWIND [1,2] AS sector
      CREATE (s)-[:SPLIT]->(:TimingGate {sector:sector, meters:b.meters * sector / 3.0})`)
    const splits = query(`MATCH (:Stage)-[:SPLIT]->(g)
      RETURN g.meters AS meters ORDER BY meters`).map((g) => g.meters)

    // Persist normalized surface transitions rather than a single road
    // type for routes crossing multiple road classes. Old saves use one span.
    query(
      `MATCH (s:Stage)
      UNWIND $sections AS part
      CREATE (s)-[:SURFACE_UNTIL {fraction:part.end}]->(:Surface {kind:part.surface})`,
      { sections },
    )
    const roadway = query(`MATCH (:Stage)-[u:SURFACE_UNTIL]->(v:Surface)
      RETURN v.kind AS surface, u.fraction AS end ORDER BY u.fraction`)

    if (previous && (previous.id == null || previous.id === comparison)) addRun(previous)
    let best = fastest()
    let bestSetup = best ? previous.setup ?? null : null
    const cues = []

    // Separate cursors let the HUD preview the next bend without evicting
    // the active call. Each refreshes only when leaving its own interval.
    function noteAt(distance, preview = false) {
      const d = Math.max(0, Math.min(length, distance))
      const index = preview ? 1 : 0
      let cue = cues[index]
      if (!cue || d < cue.start || (d >= cue.meters && cue.direction !== 'finish')) {
        cue = query(
          `MATCH (:Stage)-[c:CALLS]->(n)-[:AT]->(p)
          WHERE c.start <= $d AND (p.meters > $d OR n.direction = 'finish')
          RETURN c.start AS start, n.direction AS direction, n.grade AS grade, p.meters AS meters
          LIMIT 1`,
          { d },
        )[0]
        cues[index] = cue
      }
      return { direction: cue.direction, grade: cue.grade, distance: cue.meters - d }
    }

    async function finish(seconds, splits = null, options = {}) {
      if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Invalid finish time.')
      const setup = recordSetup(options.settings ?? settings, options.mixed)
      if (setup && (setup.ruleset === 2) !== handlingV2) throw Error('Handling changed during race.')
      const run = { id: comparison, seconds, splits, date: Date.now(), setup }
      addRun(run, ++attempt)
      const prior = best?.seconds ?? Infinity
      best = fastest()
      if (seconds < prior) bestSetup = setup
      else if (!setup || setup.mixed) return false
      const stored = await saveRecord(run)
      if (stored.seconds < best.seconds) {
        if (db) addRun(stored)
        best = stored
        bestSetup = stored.setup ?? null
      }
      return seconds < prior && stored === run
    }

    function profile() {
      const [{ turns }] = query(`MATCH (:Stage)-[:CALLS]->(n)
        WHERE n.direction <> 'finish' RETURN count(n) AS turns`)
      const [{ climb, descent }] = query(`MATCH (a:Point)-[:NEXT]->(b:Point)
        WITH b.y - a.y AS rise
        RETURN sum(CASE WHEN rise > 0 THEN rise ELSE 0 END) AS climb,
               sum(CASE WHEN rise < 0 THEN -rise ELSE 0 END) AS descent`)
      return { turns, climb, descent }
    }

    const spatial = stageGeography(query, facts, pilot, samples)
    const calls = notes.map((n) => ({ ...n, meters: samples[n.seq].meters }))
    const compiled = schedule(calls, spatial.geography, facts, samples)
    // An edit, a newly ambiguous source or a reversed copy invalidates stored hints.
    const hints =
      Array.isArray(context) && JSON.stringify(compiled) === JSON.stringify(context) ? context : compiled
    if (hints.length)
      query(
        `UNWIND $hints AS h MATCH (n:Note)-[:AT]->(p:Point {seq:h.seq})
      CREATE (n)-[:HAS_CONTEXT]->(:PaceContext {start:h.start,end:h.end,kind:h.kind,label:h.label,sources:h.sources})`,
        { hints },
      )
    return {
      ...spatial,
      calls,
      context: hints,
      points: route,
      length,
      splits,
      surfaceSpans: roadway,
      get best() {
        return best?.seconds ?? null
      },
      get bestSetup() {
        return bestSetup
      },
      get bestSplits() {
        return best?.splits ?? null
      },
      noteAt,
      telemetry(settings) {
        if (settings.telemetry !== true) return null
        const number = attempt + 1
        function analyse(run) {
          if (!db || attempt !== number) return []
          db.begin()
          try {
            return analyseRun(query, number, run)
          } finally {
            db.rollback()
          }
        }
        return telemetry({ id: comparison, notes, samples, roadway, analyse }, settings)
      },
      finish,
      profile,
      close,
    }
  } catch (error) {
    close()
    throw error
  }
}
