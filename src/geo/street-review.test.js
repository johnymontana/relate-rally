import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { openSpatial } from '@johnymontana/spatially-relate'
import { candidates, reviewSession } from './street-review.js'

async function store(t) {
  const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
  const db = await openSpatial({
    ontology: false,
    relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
    spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
  })
  t.after(() => db.close())
  return db
}
const point = (x, north, y = 0) => ({ x, y, z: -north })
const geo = { lon: 7, lat: 44, sx: 80000, sz: 111132, points: [point(0, 0), point(100, 0)] }
const target = { id: 'hut', point: [7 + 60 / 80000, 44 + 10 / 111132], height: 8 }
const today = '2026-12-26'
const item = {
  version: 1,
  captured: '2026-11-29',
  camera: {
    location: [7 + 20 / 80000, 44],
    heading: 80,
    fov: 68,
    errorM: 1,
    errorDeg: 2,
    levelUncertain: false,
  },
  rights: {
    consent: true,
    redacted: true,
    review: true,
    derive: true,
    retainSemantic: true,
    withdrawn: false,
    license: 'synthetic',
    expires: '2027-01-01',
  },
}
const decision = {
  action: 'approve',
  reason: 'facade-visible',
  version: 1,
  target: 'hut',
  capture: item.captured,
  side: 'left',
  station: 20,
  facade: 'light',
}
const review = () => ({ facade: 'light', height: 100, visibility: 'verified', private: 'do-not-copy' })

test('permissions, expiry, location, heading and uncertainty are checked before opening a view', async (t) => {
  const db = await store(t)
  let reads = 0
  for (const invalid of [
    null,
    { ...item, version: 0 },
    { ...item, captured: '2026-02-29' },
    ...['consent', 'license', 'redacted', 'review', 'derive', 'withdrawn', 'retainSemantic', 'expires'].map(
      (k) => ({ ...item, rights: { ...item.rights, [k]: undefined } }),
    ),
    ...[{ heading: 260 }, { fov: 0 }, { errorM: 30 }, { location: [0, 0] }, { location: [Infinity, 44] }].map(
      (p) => ({ ...item, camera: { ...item.camera, ...p } }),
    ),
  ])
    assert.deepEqual(
      await candidates(db, geo, target, invalid, today, () => {
        reads++
        return review()
      }),
      [],
    )
  assert.equal(reads, 0)
  for (const provider of [
    undefined,
    () => null,
    () => {
      throw Error('private')
    },
    () => ({ facade: 'construction' }),
  ])
    assert.deepEqual(await candidates(db, geo, target, item, today, provider), [])
  const [forward] = await candidates(db, geo, target, item, today, review)
  assert.deepEqual(
    [forward.station, forward.side, forward.scale, forward.visibility],
    [20, 'left', 'unverified', 'unverified'],
  )
  const opposite = { ...item, camera: { ...item.camera, location: [7 + 90 / 80000, 44], heading: 280 } }
  const [back] = await candidates(
    db,
    { ...geo, points: geo.points.toReversed() },
    target,
    opposite,
    today,
    review,
  )
  assert.deepEqual([back.station, back.side], [10, 'right'])
})

test('a second visit, uncertain level or edge of view keeps a manual approval pending', async (t) => {
  const db = await store(t)
  const repeated = { ...geo, points: [...geo.points, point(0, 0, 10), point(100, 0, 10)] }
  const refresh = await reviewSession(db, repeated, target)
  const result = await refresh(item, today, review, decision)
  assert.equal(result.proposals.length, 2)
  assert.ok(result.proposals.every((v) => v.ambiguous))
  assert.equal(result.assertion, null)
  for (const p of [{ levelUncertain: true }, { heading: 108, errorDeg: 5 }]) {
    const [v] = await candidates(
      db,
      geo,
      target,
      { ...item, camera: { ...item.camera, ...p } },
      today,
      review,
    )
    assert.ok(v.ambiguous)
  }
})

test('approval adds one scoped facade observation, removal retracts only that support and outputs are allowlisted', async (t) => {
  const db = await store(t)
  const refresh = await reviewSession(db, geo, target)
  const privateItem = {
    ...item,
    track: [[1, 2]],
    exif: 'private',
    apiKey: 'private',
    userId: 'private',
    image: 'data:image/png;base64,private',
  }
  const [initial] = (await refresh(privateItem, today, review)).proposals
  assert.equal(initial.station, 20)
  for (const change of [
    { action: 'reject' },
    { version: 2 },
    { station: 21 },
    { reason: 'unreviewed' },
    { facade: 'dark' },
    { side: 'right' },
  ]) {
    assert.equal((await refresh(privateItem, today, review, { ...decision, ...change })).assertion, null)
  }
  for (const [input, day, choice] of [
    [null, today, decision],
    [privateItem, '2027-01-01', decision],
    [{ ...item, rights: { ...item.rights, withdrawn: true } }, today, decision],
    [item, today, { action: 'reject' }],
  ]) {
    const approved = await refresh(privateItem, today, review, decision)
    assert.equal(approved.changes.added, 1)
    assert.equal(approved.landmark.facade, 'light')
    assert.equal(approved.landmark.height, 8)
    assert.equal(approved.assertion.reason, 'facade-visible')
    assert.doesNotMatch(
      JSON.stringify(approved),
      /private|track|image|apiKey|exif|location|userId|do-not-copy|7\.00025/i,
    )
    const removed = await refresh(input, day, review, choice)
    assert.equal(removed.changes.removed, 1)
    assert.deepEqual(removed.landmark, target)
    assert.equal(removed.assertion, null)
    const { rows } = await db.query('MATCH (b:Landmark) RETURN b.key AS id')
    assert.deepEqual(rows, [{ id: 'hut' }])
  }
})
