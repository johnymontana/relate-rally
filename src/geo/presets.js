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

// Fixed winter event, expressed in ten-thousandths of the smoothed climb.
// Alternate fresh snow and polished ice, ending on snow at the timing line.
const winter = [
  270, 344, 771, 883, 1510, 1640, 2110, 2285, 2780, 3000, 3500, 3670, 3960, 4075,
  4450, 4615, 5200, 5290, 5650, 5840, 6250, 6400, 6730, 6970, 7360, 7520, 7820,
  8080, 8430, 8640, 9080, 9320, 9660, 9800, 10000,
].map((end, i) => ({ surface: i % 2 ? 'ice' : 'snow', end: end / 10000 }))

export const presets = [
  { ...lineStage('malmo', 'Malmö Harbour', 'Skeppsbron', malmo.route), location: 'Skåne, Sweden' },
  {
    id: 'pikes',
    name: 'Pikes Peak',
    location: 'Colorado, USA',
    ref: 'Pikes Peak Highway',
    // Measured after projection and smoothing, verified in pikes.test.js.
    // Load the full 3D line with the DEM when opening this race.
    length: 19746.33,
    surface: 'snow',
    surfaceSpans: winter,
  },
  ...turiniPresets,
]
