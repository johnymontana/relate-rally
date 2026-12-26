import { distance } from './presets.js'
import { sampleHeight } from './terrain.js'
import { drape } from './index.js'

export const pinLimit = (recipe) => (recipe.recording ? 128 : 24)

// All positions use the physical source orientation, even on a reversed leg.
// The exact clipped bounds deliberately fail closed when the network changes.
export function reference(edge) {
  return [
    edge.wayId,
    edge.level ?? 0,
    edge.startFraction,
    edge.endFraction,
    ...edge.line[0],
    ...edge.line.at(-1),
  ].join('/')
}

export function reverseRecipe(recipe) {
  if (!recipe) return recipe
  return {
    ...recipe,
    stops: recipe.stops.toReversed().map((s) => (s.direction ? { ...s, direction: -s.direction } : s)),
  }
}

// Planner links are short (normally <=210 m). Use a common metre frame
// within each link for snapping, the preview marker and split coordinates.
function frame(edge) {
  const [x, y] = edge.line[0],
    sx = 111320 * Math.cos((y * Math.PI) / 180),
    sy = 111132
  const local = ([u, v]) => [(u - x) * sx, (v - y) * sy]
  const world = ([u, v]) => [u / sx + x, v / sy + y]
  const line = { frame: 'rally', geometry: { type: 'LineString', coordinates: edge.line.map(local) } }
  return { line, local, world }
}
export function position(store, edge, fraction) {
  if (fraction === 0) return edge.line[0]
  if (fraction === 1) return edge.line.at(-1)
  const { line, world } = frame(edge)
  const cut = store.substring(line, 0, fraction, 'fraction')
  return world(cut.parts[0].geometry.coordinates.at(-1))
}
export function nearby(store, edges, at, radius = 45) {
  const choices = []
  for (const edge of edges) {
    if (distance(at, edge.line[0]) > edge.meters + radius + 1) continue
    const { line, local } = frame(edge)
    const [result] = store.project(line, [{ at: local(at) }], radius)
    // project() includes clamped endpoints of adjacent segments. Offer the
    // nearest local minima on each occurrence, retaining stacked levels.
    const hits = result.candidates.sort((a, b) => a.residualM - b.residualM)
    const kept = []
    for (const hit of hits) {
      if (kept.some((k) => Math.abs(k.distanceM - hit.distanceM) < 12 || Math.abs(k.edge - hit.edge) <= 1))
        continue
      kept.push(hit)
      choices.push({ edge, fraction: Math.max(0, Math.min(1, hit.fraction)), metres: hit.residualM })
    }
  }
  return choices.sort((a, b) => a.metres - b.metres || a.edge.id - b.edge.id || a.fraction - b.fraction)
}

export function validateRecipe(recipe) {
  const { stops, excluded } = recipe
  if (stops.length + excluded.length > pinLimit(recipe))
    throw Error('Use up to ' + pinLimit(recipe) + ' pins and road choices.')
  if (stops.length && (stops.length < 2 || stops[0].direction || stops.at(-1).direction))
    throw Error('Add a start and finish pin, with locked roads between them.')
  for (const [i, s] of stops.entries()) {
    if (excluded.includes(s.ref))
      throw Error('Stop ' + (i + 1) + ' is on an excluded road. Remove the exclusion or move this stop.')
    if (
      s.direction != null
        ? ![1, -1].includes(s.direction)
        : !Number.isFinite(s.fraction) || s.fraction < 0 || s.fraction > 1
    )
      throw Error('Adjust stop ' + (i + 1) + '.')
  }
}

export function constrain(network, terrain, recipe, store) {
  validateRecipe(recipe)
  const { stops, excluded } = recipe
  const sources = new Map()
  for (const edge of network.edges) {
    const ref = reference(edge)
    sources.set(ref, sources.has(ref) ? null : edge)
  }
  for (const ref of [...excluded, ...stops.map((s) => s.ref)])
    if (!sources.get(ref)) throw Error('A selected road has changed or is ambiguous. Edit the route pins.')
  const nodes = network.nodes.slice(),
    edges = [],
    parts = new Map()
  for (const edge of network.edges) {
    const ref = reference(edge)
    if (excluded.includes(ref)) continue
    const pins = stops.filter((s) => s.ref === ref && !s.direction)
    const cuts = [...new Set([0, 1, ...pins.map((s) => s.fraction)])].sort((a, b) => a - b)
    const pieces = []
    const junctions = new Map([
      [0, edge.a],
      [1, edge.b],
    ])
    parts.set(ref, { pieces, junctions })
    for (let i = 1; i < cuts.length; i++) {
      const from = cuts[i - 1],
        to = cuts[i]
      let piece = edge
      if (cuts.length > 2) {
        if ((to - from) * edge.meters < 0.05)
          throw Error('Pins are less than 5 cm apart. Move one or choose the exact endpoint.')
        const { line: local, world } = frame(edge)
        const cut = store.substring(local, from, to, 'fraction')
        const line = cut.parts[0].geometry.coordinates.map(world)
        const a = junctions.get(from)
        if (to !== 1) {
          const [lon, lat] = line.at(-1)
          junctions.set(to, nodes.length)
          nodes.push({ id: nodes.length, lon, lat, elevation: sampleHeight(terrain, lon, lat) })
        }
        const b = junctions.get(to)
        line[0] = [nodes[a].lon, nodes[a].lat]
        line[line.length - 1] = [nodes[b].lon, nodes[b].lat]
        let climb = 0,
          descent = 0
        const sampled = drape(line, terrain)
        for (let k = 1; k < sampled.length; k++) {
          const rise = sampled[k][2] - sampled[k - 1][2]
          climb += Math.max(0, rise)
          descent += Math.max(0, -rise)
        }
        const meters = line.slice(1).reduce((m, p, k) => m + distance(line[k], p), 0)
        const source = (t) => edge.startFraction + t * (edge.endFraction - edge.startFraction)
        piece = {
          ...edge,
          line,
          a,
          b,
          meters,
          climb,
          descent,
          startFraction: source(from),
          endFraction: source(to),
        }
      }
      const link = { ...piece, id: edges.length }
      pieces.push(link)
      edges.push(link)
    }
  }
  const steps = stops.map((s) => {
    const { pieces, junctions } = parts.get(s.ref)
    if (!s.direction) return { vertex: junctions.get(s.fraction) }
    const links = s.direction === 1 ? pieces : pieces.toReversed()
    const vertices =
      s.direction === 1
        ? [pieces[0].a, ...pieces.map((e) => e.b)]
        : [pieces.at(-1).b, ...links.map((e) => e.a)]
    return { vertex: vertices[0], links: links.map((e) => e.id), vertices }
  })
  const locked = [...new Set(steps.flatMap((s) => s.links ?? []))]
  return { nodes, edges, recipe, steps, locked }
}

// Worker and synchronous browser fallback use identical split rules.
export async function applyRecipe(network, terrain, recipe, wasm) {
  if (!recipe) return network
  const { openSpatial } = await import('@johnymontana/spatially-relate')
  const store = await openSpatial({ ...wasm, ontology: false })
  try {
    return constrain(network, terrain, recipe, store)
  } finally {
    await store.close()
  }
}
