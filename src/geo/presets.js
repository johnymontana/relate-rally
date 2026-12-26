import malmo from './malmo.json' with { type: 'json' }
import roads from './turini.json' with { type: 'json' }

export const turiniBounds = [7.35, 43.944, 7.44, 44.014]
export const turiniRoads = roads

export function distance(a, b) {
  return Math.hypot(
    (a[0] - b[0]) * 111320 * Math.cos((a[1] + b[1]) * Math.PI / 360),
    (a[1] - b[1]) * 111132,
  )
}

function preset(id, name, ref, start, end) {
  const route = roads[id].slice(start, end)
  return lineStage(id, name, ref, route)
}

function lineStage(id, name, ref, route) {
  const length = route.slice(1).reduce((sum, p, i) => sum + distance(route[i], p), 0)
  return { id, name, ref, surface: 'asphalt', route, length }
}

export const turiniPresets = [
  preset('turini', 'Col de Turini', 'M 70', 225),
  preset('argent', 'Camp d’Argent', 'D 68', 39),
  preset('mairis', 'La Maïris', 'M 2566', 42),
  preset('moulinet', 'Route de Moulinet', 'D 2566', 3, 273),
]

export const presets = [
  { ...lineStage('malmo', 'Malmö Harbour', 'Skeppsbron', malmo.route), location: 'Skåne, Sweden' },
  ...turiniPresets,
]
