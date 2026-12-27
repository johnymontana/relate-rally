import { courseGeo } from '../drive.js'
import { measure } from './course.js'

// Integrity checks for local storage, not signatures. On plain HTTP there is
// no SubtleCrypto. Keep that origin readable with a named checksum fallback.
export async function digest(value, algorithm = globalThis.crypto?.subtle ? 'sha256' : 'local') {
  const data =
    value instanceof Blob
      ? new Uint8Array(await value.arrayBuffer())
      : ArrayBuffer.isView(value)
        ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        : new TextEncoder().encode(JSON.stringify(value))
  if (algorithm === 'sha256') {
    const hash = await crypto.subtle.digest('SHA-256', data)
    return 'sha256-' + Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
  }
  if (algorithm !== 'local') throw new Error('Unknown storage checksum.')
  let a = 2166136261,
    b = 5381
  for (const byte of data) {
    a = Math.imul(a ^ byte, 16777619)
    b = (Math.imul(b, 33) ^ byte) >>> 0
  }
  return 'local-' + data.length + '-' + (a >>> 0).toString(16) + '-' + b.toString(16)
}

const canonicalRoute = (course) => (course.facts?.reversed ? course.route.toReversed() : course.route)

// Store the final samples in forward order. A reversed copy can share them
// exactly, even if a later build changes its spline implementation.
export async function captureLine(course) {
  const route = await digest(canonicalRoute(course))
  const geo = courseGeo(course.frozen?.route === route ? course : { ...course, frozen: null })
  const { points, lon, lat, alt, sx, sz } = geo
  if (!Number.isFinite(course.length) || Math.abs(measure(points).at(-1).meters - course.length) > 0.001)
    throw new Error('Course length changed before save.')
  return { route, lon, lat, alt, sx, sz, points: course.facts?.reversed ? points.toReversed() : points }
}

// Merge adjacent equivalent widths. Subdividing a section for an unrelated
// canopy or place observation must leave the eligible time trial unchanged.
export function gameplay(course) {
  const crossSections = []
  let previous
  for (const s of course.facts?.sections ?? course.pilot?.sections ?? []) {
    const values = [s.width, s.left, s.right, s.bank, s.shoulder, s.grip, s.roughness]
    const key = JSON.stringify(values)
    if (key !== previous) crossSections.push([s.start, ...values])
    previous = key
  }
  return {
    handling: course.handlingVersion ?? 1,
    reversed: !!course.facts?.reversed,
    points: course.frozen.points,
    surface: course.surface,
    materials: course.surfaceSpans ?? [],
    crossSections,
    grip: course.grip,
    barriers: course.barriers,
    collisions: course.collisions,
    geometryAssists: course.geometryAssists,
  }
}

export async function seal(course, assets) {
  const physics = await digest(gameplay(course))
  const appearance = await digest([
    assets,
    course.imagery,
    course.pilot,
    course.facts?.buildings,
    course.facts?.forests,
  ])
  const header = { version: 2, assets, physics, appearance }
  return { ...header, checksum: await digest([course, header]) }
}

export async function verify(payload) {
  const { manifest, ...course } = payload
  const { checksum, ...header } = manifest
  if (
    header.version !== 2 ||
    typeof checksum !== 'string' ||
    (await digest([course, header], checksum.split('-')[0])) !== checksum
  )
    throw new Error('Damaged or unsupported saved course.')
}

// Keep course manifests stable when changing the live handling model.
// The original key still names the original rules, including pre-manifest saves.
export function rulesetKey(base, settings) {
  return settings?.handlingV2 ? base + '@handling-2' : base
}

export function comparisonKey(id, manifest, settings) {
  return rulesetKey(manifest ? id + '@' + manifest.physics : id, settings)
}

export function recordSetup(settings, mixed = false) {
  if (!settings) return null
  const { livery, assist, abs, tc, counter, manual, handlingV2 } = settings
  return { livery, assist, abs, tc, counter, manual, mixed, ruleset: handlingV2 ? 2 : 1 }
}

// Within each ruleset, retain one time per car, aid and gearbox combination.
// A run with mid-stage changes can still hold the overall personal best.
export function setupKey(setup) {
  if (!setup || setup.mixed) return null
  const { livery, assist, abs, tc, counter, manual } = setup
  return [livery, assist, +abs, +tc, +counter, +manual].join('/')
}
