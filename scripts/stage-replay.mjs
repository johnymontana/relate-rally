// Test-only. No browser, database access, or changes to player data.
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { Driver, preferences, profiles, tick } from '../src/controls.js'
import { Drive, Road, courseGeo } from '../src/drive.js'
import { StageClock } from '../src/stage-clock.js'
import { measure } from '../src/graph/course.js'
import { defaultStage, drape, presets } from '../src/geo/index.js'
import { turiniPresets } from '../src/geo/presets.js'
import { decodeTurini } from '../src/geo/terrain.js'
import { driver } from './driver.js'

export async function* stages() {
  const dem = await readFile(new URL('../public/geo/turini.dem', import.meta.url))
  const terrain = await decodeTurini(new Blob([dem]))
  for (const preset of presets) {
    const stage = turiniPresets.includes(preset)
      ? { ...preset, route: drape(preset.route, terrain) }
      : await defaultStage(preset.id)
    const { points } = courseGeo(stage)
    const length = measure(points).at(-1).meters
    const road = new Road({ points, length, surfaceSpans: stage.surfaceSpans }, stage.surface)
    yield { id: stage.id, road, model: stage.id === 'pikes' ? 3 : 0 }
  }
}

// One input per 50 ms. Record integer thousandths to reproduce the same
// quantised commands independently of future changes to the test driver.
export function recordInputs({ road, model }) {
  const car = new Drive(road, model)
  const inputs = []
  while (car.s < road.length) {
    if (inputs.length > road.length * 4) throw Error('Test driver stalled')
    const { side, gas, brake } = driver(car)
    const command = [side, gas, brake].map((x) => Math.round(x * 1000))
    inputs.push(command)
    const input = decode(command)
    for (let i = 0; i < 6 && car.s < road.length; i++) car.step(input, tick, profiles.sport)
  }
  return inputs
}

function decode([side, gas, brake]) {
  return { side: side / 1000, gas: gas / 1000, brake: brake / 1000 }
}

export function replay({ road, model }, inputs, fps, trace, stallMs = 0) {
  const car = new Drive(road, model)
  const controls = new Driver(preferences(profiles.sport))
  const clock = new StageClock([road.length / 3, (2 * road.length) / 3])
  let next = 0, now = 0, peak = 0, off = 0
  while (car.s < road.length && now <= inputs.length * 50 + 500) {
    const ms = now === 0 && stallMs ? stallMs : 1000 / fps
    now += ms
    while (next < inputs.length && next * 50 <= now + 1e-6) {
      controls.send('touch', decode(inputs[next]), next * 50 + 1)
      next++
    }
    controls.advance(now, ms / 1000, (input) => {
      car.step(input, tick, profiles.sport)
      clock.step(car)
      peak = Math.max(peak, car.u)
      off += Number(car.off)
      trace?.([clock.ticks, input.side, input.gas, input.brake, car.s, car.d, car.u,
        car.yaw, clock.splits.length, clock.added])
      return car.s < road.length
    })
  }
  return {
    finished: car.s >= road.length,
    ticks: clock.ticks,
    gates: clock.splits.map((s) => Math.round(s / tick)),
    penalties: clock.penalties.length,
    peakKmh: Math.round(peak * 3.6),
    off,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const trace = process.argv.includes('--trace')
  const baseline = new URL('../tests/fixtures/driving/', import.meta.url)
  for await (const stage of stages()) {
    if (trace && !process.argv.includes(stage.id)) continue
    if (trace) {
      const { inputs } = JSON.parse(await readFile(new URL(stage.id + '.json', baseline)))
      const rate = Number(process.argv.find((v) => v.startsWith('--fps='))?.slice(6) ?? 60)
      if (![30, 60, 120].includes(rate)) throw Error('Expected 30, 60 or 120 fps')
      console.log('tick,steer,gas,brake,metres,offset,u,yaw,gates,penaltySeconds')
      replay(stage, inputs, rate, (row) => console.log(row.join(',')), process.argv.includes('--stall') ? 400 : 0)
    } else {
      const inputs = recordInputs(stage)
      console.log(stage.id, replay(stage, inputs, 60))
    }
  }
}
