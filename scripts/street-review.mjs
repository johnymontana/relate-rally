import { readFileSync, statSync } from 'node:fs'
import { openSpatial } from '@johnymontana/spatially-relate'
import { prepareNetwork, decodeNetwork } from '../src/geo/network.js'
import { decodeTurini } from '../src/geo/terrain.js'
import { planCourse } from '../src/graph/planner.js'
import { courseGeo } from '../src/drive.js'
import { reviewSession } from '../src/geo/street-review.js'
import pack from '../src/geo/m70.json' with { type: 'json' }
import reference from '../tests/fixtures/turini.json' with { type: 'json' }

// Only the generated 925 m control is bundled. The sample tone is fictional.
function fixture(geo) {
  const pose = reference.stages.m70.views.find((v) => v.m === 925)
  const camera = {
    location: [geo.lon + pose.eye[0] / 1000 / geo.sx, geo.lat - pose.eye[2] / 1000 / geo.sz],
    heading: (Math.atan2(pose.look[0] - pose.eye[0], pose.eye[2] - pose.look[2]) * 180) / Math.PI,
    fov: 70,
    errorM: 1,
    errorDeg: 2,
    levelUncertain: false,
  }
  return {
    version: 1,
    camera,
    captured: '2026-12-20',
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
    observation: { facade: 'ochre' },
  }
}
function local(path) {
  if (!statSync(path).isFile() || statSync(path).size > 16384) throw Error()
  const doc = JSON.parse(readFileSync(path, 'utf8'))
  if (doc?.rights?.license !== 'local-permission') throw Error()
  return doc
}

async function run() {
  const wasm = (id) => readFileSync(new URL(import.meta.resolve(id)))
  const db = await openSpatial({
    ontology: false,
    relateWasm: wasm('@relate/relate-wasm/relate_bg.wasm'),
    spatialWasm: wasm('@johnymontana/spatially-relate/spatial.wasm'),
  })
  try {
    const asset = (file) => new Blob([readFileSync(new URL('../public/geo/' + file, import.meta.url))])
    const terrain = await decodeTurini(asset('turini.dem'))
    const roads = await decodeNetwork(asset('roads.json.gz'))
    const geo = courseGeo(
      planCourse(prepareNetwork(roads, reference.ring, terrain), terrain, reference.preferences),
    )
    const b = pack.buildings.find((b) => b.id === 'BATIMENT0000000328055978')
    const refresh = await reviewSession(db, geo, { id: b.id, point: b.place.point, height: b.height })
    const path = process.argv[2]
    const item = path ? local(path) : fixture(geo)
    const day = path ? new Date().toISOString().slice(0, 10) : '2026-12-26'
    const inspect = () => item.observation
    const result = await refresh(item, day, inspect, item.decision)
    console.log(JSON.stringify(result, null, 2))
    if (!path) {
      const approved = await refresh(item, day, inspect, {
        action: 'approve',
        reason: 'facade-visible',
        target: b.id,
        capture: item.captured,
        station: 925,
        side: 'left',
        facade: 'ochre',
        version: 1,
      })
      const removed = await refresh(null, day, inspect)
      console.log(
        JSON.stringify(
          { approved: approved.assertion, withdrawn: removed.changes, restored: removed.landmark },
          null,
          2,
        ),
      )
      if (!approved.assertion || removed.changes.removed !== 1) throw Error()
    }
  } finally {
    await db.close()
  }
}
run().catch(() => {
  console.error('Local review unavailable. Check the form, rights and pinned files.')
  process.exitCode = 1
})
