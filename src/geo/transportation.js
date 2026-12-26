// Evaluation only. Read the entire referenced extract before polygon clipping.
// A missing connector outside the polygon can invalidate a road inside it.
import { distance } from './presets.js'
import { prepareNetwork } from './network.js'
import { classifySurface } from '../materials.js'
import { mappedWidth } from './width.js'

export async function readTransportation(store, { segments, connectors, references }) {
  const present = new Set(references.connectors)
  for (const segment of references.segments) {
    for (const { connector_id } of segment.connectors)
      if (!present.has(connector_id))
        throw Error('Incomplete ' + segment.id + ' · missing connector ' + connector_id)
  }
  const { details } = await store.run('overture-to-graph', { theme: 'transportation', intervals: true }, [
    new File([segments], 'type=segment/roads.parquet'),
    new File([connectors], 'type=connector/points.parquet'),
  ])
  check(
    details?.missingConnectorRefs === 0 &&
      details.lostPieces === 0 &&
      details.segmentsWritten === references.segments.length,
    'import lost pieces or connector references',
  )
  const { rows } = await store.query(`MATCH (a:Connector)-[s:SEGMENT]->(b:Connector)
    RETURN a.key AS start, b.key AS end, properties(s) AS arc`)
  return { provider: 'overture', rows, references, details }
}

function check(ok, message) {
  if (!ok) throw Error('Incomplete Transportation network · ' + message)
}

// Package WKT uses longitude first. Reject unknown geometries rather than
// inventing a straight road between two distant connectors.
function coordinates(wkt) {
  const match = /^LINESTRING\s*\(([^()]+)\)$/i.exec(wkt)
  check(match, 'invalid line')
  const line = match[1].split(',').map((p) => p.trim().split(/\s+/).map(Number))
  check(line.length > 1 && line.every((p) => p.length === 2 && p.every(Number.isFinite)), 'invalid point')
  return line
}

function slice(line, cuts) {
  const accumulated = [0]
  for (let i = 1; i < line.length; i++) accumulated.push(accumulated[i - 1] + distance(line[i - 1], line[i]))
  const total = accumulated.at(-1)
  check(total > 0, 'zero length')
  const parts = []
  let i = 1,
    part = [line[0]]
  for (const at of cuts.slice(1)) {
    const target = at * total
    while (i < line.length - 1 && accumulated[i] < target - 1e-7) part.push(line[i++])
    const a = line[i - 1],
      b = line[i]
    const t = (target - accumulated[i - 1]) / (accumulated[i] - accumulated[i - 1])
    const p =
      Math.abs(target - accumulated[i]) < 1e-7 ? b : [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
    part.push(p)
    if (p === b) i++
    parts.push(part)
    part = [p]
  }
  return parts
}

const identity = (id, a, b) => JSON.stringify([id, a, b])

// Both directed arcs normally describe the same physical line. A one-way
// restriction can remove one arc. Normalize local fractions before splitting.
function physical(rows, references) {
  const endpoints = new Map()
  function anchor(id, point) {
    if (endpoints.has(id)) check(distance(endpoints.get(id), point) < 0.25, 'inconsistent connector ' + id)
    endpoints.set(id, point)
  }
  const groups = new Map()
  for (const { start, end, arc } of rows) {
    const { sourceKey: id, sourceStart: a, sourceEnd: b, sourceDirection: direction } = arc
    check(
      id && start && end && a >= 0 && a < b && b <= 1 && ['forward', 'backward'].includes(direction),
      'missing source span',
    )
    const key = identity(id, a, b)
    const group = groups.get(key) ?? {}
    check(!group[direction], 'duplicate arc ' + key)
    group[direction] = { start, end, arc }
    groups.set(key, group)
  }
  const pieces = [],
    omitted = []
  for (const segment of [...references.segments].sort((a, b) => a.id.localeCompare(b.id))) {
    const { connectors, id } = segment
    check(
      connectors.length >= 2 && connectors[0].at === 0 && connectors.at(-1).at === 1,
      'connector endpoints ' + id,
    )
    for (let i = 1; i < connectors.length; i++) {
      const { at: a, connector_id: start } = connectors[i - 1],
        { at: b, connector_id: end } = connectors[i]
      const key = identity(id, a, b)
      const group = groups.get(key)
      check(start && end && a >= 0 && a < b && b <= 1, 'invalid connector order ' + key)
      if (!group) {
        // Even a completely private road may be absent from SEGMENT.
        // Keep all omitted references in the report and block activation.
        omitted.push({ id, a, b, start, end, access: segment.access_restrictions })
        continue
      }
      groups.delete(key)
      const { forward, backward } = group
      if (forward) check(forward.start === start && forward.end === end, 'forward connector ' + key)
      if (backward) check(backward.start === end && backward.end === start, 'reverse connector ' + key)
      const primary = forward ?? backward
      const line = coordinates(primary.arc.geom)
      if (!forward) line.reverse()
      if (forward && backward) {
        const other = coordinates(backward.arc.geom).reverse()
        check(
          line.length === other.length && line.every((p, i) => distance(p, other[i]) < 0.05),
          'conflicting shape ' + key,
        )
      }
      anchor(start, line[0])
      anchor(end, line.at(-1))
      pieces.push({ segment, a, b, start, end, group, line })
    }
  }
  check(groups.size === 0, 'unexpected source arc')
  return { pieces, omitted }
}

function attributes(group) {
  const fields = new Map(),
    cuts = new Set([0, 1])
  for (const { arc } of Object.values(group)) {
    const intervals = JSON.parse(arc.roadIntervals)
    const back = arc.sourceDirection === 'backward'
    check(
      intervals.version === 1 &&
        intervals.direction === arc.sourceDirection &&
        intervals.source[0] === arc.sourceStart &&
        intervals.source[1] === arc.sourceEnd,
      'interval version or span',
    )
    for (const [field, rows] of Object.entries(intervals.fields)) {
      if (!['roadSurface', 'roadFlags', 'width', 'level', 'access'].includes(field)) continue
      for (const { local, applies, rule } of rows) {
        if (applies === false) continue
        check(applies === true || field === 'access', 'unknown ' + field + ' applicability')
        check(
          local && local[0] >= 0 && local[0] < local[1] && local[1] <= 1,
          'invalid ' + field + ' interval',
        )
        const [a, b] = back ? [1 - local[1], 1 - local[0]] : local
        cuts.add(a)
        cuts.add(b)
        if (!fields.has(field)) fields.set(field, [])
        fields.get(field).push({ a, b, rule })
      }
    }
  }
  return {
    cuts: [...cuts]
      .sort((a, b) => a - b)
      .filter((v, i, arr) => v === 1 || (v < 1 - 1e-10 && (!i || v - arr[i - 1] > 1e-10))),
    at(field, t) {
      const selected = (fields.get(field) ?? []).filter((r) => r.a <= t && t < r.b)
      return [...new Map(selected.map((r) => [JSON.stringify(r.rule), r.rule])).values()]
    },
  }
}

function ineligible(rule) {
  const when = rule.when
  if (when?.mode?.length && when.mode.every((m) => ['bicycle', 'foot', 'horse'].includes(m))) return false
  if (when?.recognized?.length || when?.using?.length || when?.vehicle?.length || when?.during) return true
  return rule.access_type !== 'allowed' && !when?.heading
}

function waysFor({ pieces, omitted }) {
  const ways = [],
    diagnostics = { omitted, nonMotor: 0, restricted: 0, turns: 0, conflicts: 0 }
  for (const { segment, a, b, start, end, group, line } of pieces) {
    const { id } = segment
    const { arc } = group.forward ?? group.backward
    const directions = ['forward', 'backward'].filter((d) => group[d]?.arc.car)
    if (!directions.length || ['path', 'steps', 'footway', 'cycleway', 'bridleway'].includes(arc.class)) {
      diagnostics.nonMotor++
      continue
    }
    const { cuts, at } = attributes(group)
    const parts = slice(line, cuts)
    const fraction = (t) => a + t * (b - a)
    const key = (t) => (t === 0 ? 'c/' + start : t === 1 ? 'c/' + end : 'r/' + id + '/' + fraction(t))
    for (let j = 0; j < parts.length; j++) {
      const lo = cuts[j],
        hi = cuts[j + 1],
        mid = (lo + hi) / 2
      const flags = at('roadFlags', mid).flatMap((r) => r.values)
      const access = at('access', mid)
      if (
        access.some(ineligible) ||
        flags.some((f) => ['is_abandoned', 'is_under_construction', 'is_proposed'].includes(f))
      ) {
        diagnostics.restricted++
        continue
      }
      const value = (field) => {
        const unique = new Set(at(field, mid).map((r) => r.value))
        if (unique.size > 1) diagnostics.conflicts++
        else return [...unique][0]
      }
      const width = value('width'),
        surface = value('roadSurface')
      const points = parts[j]
      const index = ways.length
      // Parallel roads may have the same two connectors. A private midpoint
      // prevents the OSM physical-link deduplicator from collapsing them.
      if (points.length === 2)
        points.splice(
          1,
          0,
          points[0].map((v, k) => (v + points[1][k]) / 2),
        )
      const nodeIds = points.map((_, k) => 'v/' + index + '/' + k)
      nodeIds[0] = key(lo)
      nodeIds[nodeIds.length - 1] = key(hi)
      ways.push({
        wayId: index,
        line: points,
        nodeIds,
        ...classifySurface({ highway: arc.class, surface }),
        ...mappedWidth({ width }),
        level: value('level'),
        source: {
          id,
          from: fraction(lo),
          to: fraction(hi),
          directions,
          oneway: !!arc.oneway,
          flags,
          access,
          version: segment.version,
        },
      })
    }
  }
  return { ways, diagnostics }
}

export function providerNetwork(source, ring, terrain) {
  if (source.provider === 'osm' && !source.rows) return prepareNetwork(source.ways, ring, terrain)
  check(source.provider === 'overture' && !source.ways, 'select exactly one provider')
  const graph = physical(source.rows, source.references)
  check(
    source.details?.closedPieces === graph.omitted.length && source.details.pieces === graph.pieces.length,
    'piece count mismatch',
  )
  const { ways, diagnostics } = waysFor(graph)
  diagnostics.conditionalRules = source.details.accessRules?.conditional ?? 0
  diagnostics.turns = source.references.segments.reduce(
    (n, s) => n + (s.prohibited_transitions?.length ?? 0),
    0,
  )
  const network = prepareNetwork(ways, ring, terrain)
  for (const edge of network.edges) {
    const { source } = ways[edge.wayId]
    const map = (t) => source.from + t * (source.to - source.from)
    edge.startFraction = map(edge.startFraction)
    edge.endFraction = map(edge.endFraction)
    edge.wayId = source.id
    // Graph properties must be flat. Keep raw evidence separately for audit.
    edge.transport = JSON.stringify(source)
  }
  return { ...network, diagnostics }
}
