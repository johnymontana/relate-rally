import { openDB } from 'idb'

// A private, lazily opened store keeps coaching optional even for players with
// an older tab open on the courses/records DB. Never persist raw input traces.
let generation = 0
const database = 'relate-rally-coaching'
const devices = ['touch', 'keyboard', 'gamepad']
export const setupFields = [
  'mode',
  'pedals',
  'assist',
  'abs',
  'tc',
  'counter',
  'manual',
  'sensitivity',
  'deadzone',
  'returnRate',
  'profile',
  'livery',
  'precision',
  'flickShift',
  'handlingV2',
]

// Runs recorded before these switches existed used classic controls and handling.
export function compatibleSetup(previous, current) {
  const saved = { precision: false, flickShift: false, handlingV2: false, ...previous }
  return setupFields.every((key) => saved[key] !== undefined && saved[key] === current[key])
}

function historyDB() {
  return openDB(database, 1, {
    upgrade(db) {
      db.createObjectStore('history')
    },
  })
}

const forgetListeners = new Set()
export function onForget(listener) {
  forgetListeners.add(listener)
  return () => forgetListeners.delete(listener)
}

export async function completedRuns(key) {
  const db = await historyDB()
  try {
    const rows = await db.get('history', key)
    return Array.isArray(rows) ? rows.slice(-8).filter(validRun) : []
  } finally {
    db.close()
  }
}

export async function clearTelemetry(stageId) {
  for (const listener of forgetListeners) listener()
  if (stageId === undefined) generation++
  else if (indexedDB.databases && !(await indexedDB.databases()).some((db) => db.name === database)) return
  const db = await historyDB()
  try {
    if (stageId === undefined) await db.clear('history')
    else await db.delete('history', stageId)
  } finally {
    db.close()
  }
}

async function remember(id, entry, active) {
  const db = await historyDB()
  try {
    if (!active()) return null
    const tx = db.transaction('history', 'readwrite')
    const update = tx.store.get(id).then(async (previous) => {
      const runs = Array.isArray(previous) ? previous.filter(validRun).slice(-8) : []
      if (active()) await tx.store.put([...runs.slice(-7), entry], id)
      return runs
    })
    // On quota failure both the request and the transaction can reject.
    const [runs] = await Promise.all([update, tx.done])
    return runs
  } finally {
    db.close()
  }
}

function validRun(run) {
  return (
    Number.isFinite(run?.seconds) &&
    run.seconds > 0 &&
    Number.isFinite(run.controls?.sensitivity) &&
    Array.isArray(run.corners) &&
    run.corners.every((c) => Number.isFinite(c?.key))
  )
}

// Bracket each pace-note apex with up to 80 m of approach and 30 m of
// exit. Split close turns at the midpoint. Keep long straights separate.
function sections(notes, samples) {
  const parts = []
  let start = 0
  for (let i = 0; i < notes.length; i++) {
    const apex = samples[notes[i].seq].meters
    if (notes[i].direction === 'finish') {
      parts.push({ start, apex, near: false, call: i })
      break
    }
    const approach = Math.max(start, apex - 80)
    if (start < approach) parts.push({ start, apex, near: false, call: i })
    parts.push({ start: approach, apex, near: true, call: i })
    const next = samples[notes[i + 1].seq].meters
    start = Math.min(apex + 30, (apex + next) / 2)
  }
  return parts
}

// Trigger braking edges on the physics clock, independent of the decimated
// statistics. Only a distance per corner survives, never a trace of inputs.
// Each pass over the same stretch (including in reverse) updates one bucket.
export function telemetry({ id, notes, samples, roadway, analyse }, settings) {
  const controls = Object.fromEntries(setupFields.map((key) => [key, settings[key]]))
  const parts = sections(notes, samples)
  const braking = []
  const sequence = new Set()
  const length = samples.at(-1).meters
  const rows = new Map()
  const epoch = generation
  let cancelled = false,
    finished = false
  let part = 0,
    span = 0,
    ticks = 0,
    lastSide = 0,
    contact = false,
    brakingNow = false,
    current
  const active = () => !cancelled && epoch === generation

  function device(source) {
    if (finished || !active() || !devices.includes(source)) return
    controls.device = !controls.device || controls.device === source ? source : 'mixed'
  }

  function sample(car, input, penaltyHit) {
    if (finished || !active()) return
    const hit = penaltyHit ?? (car.impact > 0.05 && !contact)
    contact = car.impact > 0.05
    const tick = ticks++ % 12 === 0
    const brake = input.brake > 0.15 && car.u > 3 && !car.reverse
    const onset = brake && !brakingNow
    brakingNow = brake
    if (!tick && !hit && !brake) return
    const s = car.s
    const before = part
    while (part > 0 && s < parts[part].start) part--
    while (part + 1 < parts.length && s >= parts[part + 1].start) part++
    const { call, apex, near } = parts[part]
    if (part !== before) lastSide = 0
    if (onset && notes[call].direction !== 'finish') {
      // Straights immediately preceding a turn share its call. An onset on
      // the exit of a linked bend may belong to either member of the pair.
      const next = notes[call + 1]
      if (s > apex && next && next.direction !== 'finish' && samples[next.seq].meters - apex < 115) {
        sequence.add(call)
        sequence.add(call + 1)
      } else {
        braking[call] ??= Math.round(apex - s)
      }
    }
    if (brake && !onset && call !== parts[before].call && notes[call].direction !== 'finish') {
      sequence.add(call)
    }
    if (!tick && !hit) return
    while (span > 0 && s < roadway[span - 1].end * length) span--
    while (span + 1 < roadway.length && s >= roadway[span].end * length) span++
    const key = part * roadway.length + span
    current = rows.get(key)
    if (!current) {
      current = {
        key,
        call,
        span,
        near,
        count: 0,
        impacts: 0,
        resets: 0,
        off: 0,
        corrections: 0,
        catches: 0,
        locks: 0,
        wheelspin: 0,
        slides: 0,
        overlap: 0,
        hand: 0,
        brake: 0,
        throttle: 0,
        speed: 0,
      }
      rows.set(key, current)
    }
    if (hit) {
      current.impacts++
      current.hitAt ??= Math.round(s)
    }
    if (!tick) return
    current.count++
    current.speed += Math.hypot(car.u, car.v)
    current.brake += +input.brake
    current.throttle += +input.gas
    if (input.brake > 0.15 && input.gas > 0.15) current.overlap++
    if (input.hand > 0.15) current.hand++
    if (car.off) current.off++
    if (car.lock > 0.25 && input.brake > 0.15) current.locks++
    if (car.spinSlip > 0.25 && input.gas > 0.15) current.wheelspin++
    if (car.slip > 0.55) current.slides++
    if (Math.abs(input.side) > 0.25) {
      const side = Math.sign(input.side)
      if (lastSide && side !== lastSide) {
        const oppositeLock = side * car.yaw < 0 && Math.abs(car.rear?.angle) > 0.055
        if (oppositeLock) current.catches++
        else current.corrections++
      }
      lastSide = side
    }
  }

  function reset() {
    if (current && !finished && active()) current.resets++
    // An approach restarted before the apex must not inherit the first try.
    const { call } = parts[part]
    delete braking[call]
    sequence.delete(call)
    brakingNow = false
    lastSide = 0
    contact = false
  }
  function cancel() {
    cancelled = true
    rows.clear()
  }
  async function finish(seconds) {
    if (!active() || finished || !rows.size) return null
    finished = true
    // A continuous braking manoeuvre can start on a different surface from
    // the apex. Keep the turn's first braking point across all its surfaces.
    for (const row of rows.values()) {
      if (!row.near) continue
      if (sequence.has(row.call)) row.sequence = true
      else if (braking[row.call] != null) row.brakeAt = braking[row.call]
    }
    const corners = analyse({ seconds, controls, rows: [...rows.values()] })
    rows.clear()
    if (!corners.length) return null
    const run = { seconds, controls, corners }
    const prior = await remember(id, run, active).catch(() => null)
    return active() ? report(run, prior, settings.units) : null
  }
  return { sample, device, reset, cancel, finish }
}

// Attach the aggregates to this exact timed Run in the active stage graph.
// Read through the existing Notes and Surface nodes to locate trouble spots.
// The caller rolls back these analysis nodes after the report is materialized.
export function analyseRun(query, attempt, { seconds, controls, rows }) {
  query(
    `MATCH (r:Run {attempt:$attempt})-[:ON]->(s:Stage)
    WHERE r.seconds = $seconds
    CREATE (:Driver)-[:COMPLETED]->(r)-[:USED]->(settings:ControlProfile)
    SET settings = $controls
    WITH r, s MATCH (s)-[:CALLS]->(n:Note)-[:AT]->(p)
    WITH r, s, n, p ORDER BY p.seq
    WITH r, s, collect(n) AS calls
    MATCH (s)-[u:SURFACE_UNTIL]->(v:Surface)
    WITH r, calls, u, v ORDER BY u.fraction
    WITH r, calls, collect(v) AS surfaces
    UNWIND $rows AS row
    WITH r, row, calls[row.call] AS call, surfaces[row.span] AS surface
    CREATE (r)-[:TRAVERSED]->(c:Corner)-[:FOR_CALL]->(call),
           (c)-[:HAS_TELEMETRY]->(a:DrivingSample)-[:ON_SURFACE]->(surface)
    SET a = row`,
    { attempt, seconds, controls, rows },
  )
  return query(`MATCH (:Driver)-[:COMPLETED]->(r)-[:USED]->(:ControlProfile)
    MATCH (r)-[:TRAVERSED]->(c)-[:FOR_CALL]->(n)-[:AT]->(p)
    MATCH (c)-[:HAS_TELEMETRY]->(a)-[:ON_SURFACE]->(v)
    RETURN properties(a) AS data, n.direction AS direction, n.grade AS grade,
      p.meters AS meters, v.kind AS surface,
      a.impacts * 20 + a.resets * 30 + a.off + a.locks * 0.5 +
      a.wheelspin * 0.25 + a.corrections AS score
    ORDER BY score DESC, meters`).map(({ data, ...info }) => ({ ...data, ...info }))
}

function recommendation(c, controls, earlier, distance) {
  const lostLine = c.impacts || c.resets || c.off >= 4
  if (c.locks >= 3) {
    return `Wheels locked for ${(c.locks / 10).toFixed(1)} s. Ease brake pressure${controls.abs ? ' as you turn.' : ' or try ABS.'}`
  }
  if (c.wheelspin >= 5) {
    return `Wheelspin for ${(c.wheelspin / 10).toFixed(1)} s. Feed in throttle as you unwind the steering.`
  }
  if (lostLine) {
    if (c.hand >= 5 && c.slides >= 3) {
      return 'Release the handbrake sooner and catch the rotation with a small steering input.'
    }
    if (c.near && c.brakeAt != null) {
      const clean = earlier.find(
        (p) => !p.off && !p.impacts && !p.resets && p.brakeAt > Math.max(0, c.brakeAt) + 5,
      )
      if (clean)
        return `On a clean pass you braked ${distance(clean.brakeAt)} before the apex. Try that point again.`
      if (c.brakeAt < 15 && c.grade <= 3)
        return 'Try braking earlier in a straight line, then ease off as you turn.'
    }
    return c.near
      ? 'Reduce entry speed and leave more room at the exit.'
      : 'Use smaller steering inputs to hold the centre.'
  }
  if (c.catches) return 'You applied opposite lock and kept the line. Compare exit speed on your next pass.'
  if (c.corrections >= 3) {
    const action = controls.sensitivity > 0.5 ? 'Try lower sensitivity' : 'Try smaller inputs'
    return `${c.corrections} steering reversals. ${action} and compare your next run.`
  }
  return 'Repeat your line and compare times with one control setting changed.'
}

function comparisonWithBest(seconds, prior) {
  if (!prior?.length) return ''
  const previous = prior.reduce((best, r) => (best.seconds < r.seconds ? best : r))
  const delta = seconds - previous.seconds
  const { mode, sensitivity, device } = previous.controls
  const steering = device && device !== 'touch' ? device : mode
  const label = `${steering} at ${Math.round(sensitivity * 100)}%`
  if (Math.abs(delta) < 0.005) return `Matched your best recent run (${label}).`
  return `${Math.abs(delta).toFixed(2)} s ${delta < 0 ? 'quicker' : 'slower'} than your best recent run (${label}).`
}

export function report({ seconds, controls, corners }, prior, units) {
  const total = (field) => corners.reduce((sum, c) => sum + c[field], 0)
  const count = (n, label) => `${n} ${label}${n === 1 ? '' : 's'}`
  const summary = `${count(total('impacts'), 'impact')} · ${(total('off') / 10).toFixed(1)} s off road · ${count(total('corrections'), 'correction')}`
  const c = corners[0]
  const distance = (m) => (units === 'mi' ? `${Math.round(m / 0.3048)} ft` : `${Math.round(m)} m`)
  const location = c.near ? `${c.direction} ${c.grade} at ${distance(c.meters)}` : 'straight'
  const earlier = (prior ?? [])
    .filter((run) => controls.livery == null || compatibleSetup(run.controls, controls))
    .flatMap((run) => run.corners.filter((p) => p.key === c.key && p.surface === c.surface))
  const repeated = earlier.some((p) => Math.abs(p.hitAt - c.hitAt) <= 30)
  const tip = recommendation(c, controls, earlier, distance)
  const advice = `${c.surface} ${location} · ${repeated ? 'Repeated impact. ' : ''}${tip}`
  const recent = [
    { seconds, controls },
    ...(prior ?? [])
      .slice(-7)
      .reverse()
      .map(({ seconds, controls }) => ({ seconds, controls })),
  ]
  return {
    summary,
    comparison: comparisonWithBest(seconds, prior),
    advice,
    corners,
    recent,
    saved: prior !== null,
  }
}
