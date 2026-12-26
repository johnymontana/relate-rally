// Generate a local two-alternative recognition test. Use the same 12 camera
// poses, physical roads and direction for both variants. Never modify saves.
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { randomInt, randomUUID } from 'node:crypto'
import { blankPanel, blankSurvey, stations } from './m70-study.mjs'

const study = randomUUID()
const out = resolve(process.argv[2] || '.m70-study/' + study)
await mkdir(out, { recursive: true })
const server = await createServer({ server: { host: '127.0.0.1', port: 5178 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.text().includes('Shader Error')) errors.push(m.text())
  })
  const origin = server.resolvedUrls.local[0]
  await page.route('**/*', (r) =>
    r.request().url() === origin
      ? r.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' })
      : r.request().url().startsWith(origin)
        ? r.continue()
        : r.abort(),
  )
  await page.goto(origin)
  const results = await page.evaluate(async (stations) => {
    const { buildStage } = await import('/src/geo/index.js')
    const { approach, compilePilot, reversePilot } = await import('/src/geo/m70.js')
    const pack = (await import('/src/geo/m70.json')).default
    const { project, Road, Drive } = await import('/src/drive.js')
    const { reverseSurfaces } = await import('/src/graph/course.js')
    const { driver } = await import('/scripts/driver.js')
    const { buildGraph } = await import('/src/graph/index.js')
    const { prefs } = await import('/src/ui.js')
    const { screen } = await import('/src/graphics.js')
    const { world } = await import('/src/world.js')
    const [w, s, e, n] = approach
    const start = performance.now()
    const course = await buildStage(
      [
        [w, s],
        [w, n],
        [e, n],
        [e, s],
      ],
      { preferences: { surface: 'asphalt', elevation: 'uphill' } },
    )
    const pilot = compilePilot(course, project(course.route), pack)
    const preview = await buildGraph({
      ...course,
      id: 'view',
      pilot,
      points: project(course.route).points,
    })
    const {
      length,
      geography: { landmarks },
    } = preview
    preview.close()
    const buildMs = performance.now() - start
    window.review = async (enhanced, reverse, quality) => {
      prefs.quality = quality
      const geo = project(reverse ? course.route.slice().reverse() : course.route)
      const g = await buildGraph({
        ...course,
        id: 'review-' + enhanced + '-' + reverse,
        points: geo.points,
        surfaceSpans: reverse ? reverseSurfaces(course.surfaceSpans) : course.surfaceSpans,
        pilot: enhanced ? (reverse ? reversePilot(pilot) : pilot) : null,
      })
      const road = new Road(g, course.surface)
      const car = new Drive(road)
      let framesDriven = 0,
        off = 0,
        input
      const splits = []
      while (car.s < road.length && framesDriven < 120 * 240) {
        if (framesDriven % 6 === 0) input = driver(car)
        car.step(input, 1 / 120)
        framesDriven++
        if (car.off) off++
        if (car.s >= g.splits[splits.length]) splits.push(framesDriven / 120)
      }
      if (car.s !== road.length || splits.length !== 2) throw Error('Replay did not finish')
      const replay = { seconds: framesDriven / 120, splits, off }
      // The browser context is disposable. Reopen the record on High.
      if (
        quality === 'high' &&
        (g.best !== replay.seconds || JSON.stringify(g.bestSplits) !== JSON.stringify(splits))
      )
        throw Error('Earlier time or split record missing')
      await g.finish(replay.seconds, splits)
      const view = screen(document.body)
      const { scene, renderer, camera } = view
      camera.far = quality === 'high' ? 665 : 375
      const init = performance.now()
      const draw = await world(scene, road, geo, course)
      const setup = performance.now() - init
      const frames = [],
        times = []
      for (const m of stations) {
        const pos = reverse ? g.length - m : m
        const p = road.at(pos)
        camera.position.set(p.x, p.y + 1.45, p.z)
        camera.rotation.set(p.slope - 0.062, -p.h, 0, 'YXZ')
        draw(pos)
        const t = performance.now()
        renderer.render(scene, camera)
        frames.push(renderer.domElement.toDataURL('image/jpeg', 0.89))
        times.push(performance.now() - t)
      }
      // Force completion of the measured frame. Exclude JPEG encoding,
      // shader startup and the six captures above from the warm sample.
      const warm = []
      const gl = renderer.getContext(),
        pixel = new Uint8Array(4)
      for (let i = 0; i < 20; i++) {
        const start = performance.now()
        const pos = (reverse ? g.length - 1024 : 924) + 5 * i
        const p = road.at(pos)
        camera.position.set(p.x, p.y + 1.45, p.z)
        camera.rotation.set(p.slope - 0.062, -p.h, 0, 'YXZ')
        draw(pos)
        renderer.render(scene, camera)
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        warm.push(performance.now() - start)
      }
      const counts = { ...renderer.info.memory }
      view.close()
      g.close()
      return { frames, times, warm, replay, setup, counts }
    }
    return { buildMs, length, landmarks, bytes: JSON.stringify(pilot).length }
  }, stations)
  console.log(results)
  const views = [],
    metrics = []
  for (const reverse of [false, true]) {
    let reference
    for (const enhanced of [false, true]) {
      const { frames, ...summary } = await page.evaluate(
        ([enhanced, reverse]) => window.review(enhanced, reverse, 'low'),
        [enhanced, reverse],
      )
      metrics.push({ enhanced, reverse, quality: 'low', ...summary })
      if (!enhanced) reference = frames
      else {
        frames.forEach((frame, i) => views.push({ pair: [reference[i], frame], reverse, i }))
        const high = await page.evaluate(async (rev) => {
          const { frames, ...v } = await window.review(true, rev, 'high')
          return v
        }, reverse)
        if (JSON.stringify(summary.replay) !== JSON.stringify(high.replay))
          throw Error('Quality changed replay')
        metrics.push({ enhanced, reverse, quality: 'high', ...high })
      }
      console.log({ enhanced, reverse, ...summary })
    }
  }
  if (errors.length) throw Error(errors.join('\n'))
  const key = []
  let html =
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Rally road study</title><style>body{font:18px system-ui;background:#17191a;color:#eee;max-width:1400px;margin:2em auto;padding:1em}img{width:49%}section{margin-bottom:3em;break-inside:avoid}@media print{body{background:white;color:black;font-size:12pt;margin:0}input{color:black}}input{font:inherit;max-width:90%}</style><h1>Which view matches the road?</h1><p>Compare left and right from the same position. Identify a landmark in each view or enter “unsure” before choosing a preference. Record which view looks closer to the real place. Print to PDF to keep your responses. No answers are sent.</p><small>Roads © OpenStreetMap contributors (ODbL) · terrain, imagery and building data © IGN 2026 (Licence Ouverte 2.0) · POI from Overture Maps / Meta (CDLA Permissive 2.0).</small>'
  html += '<p>Study ' + study + '</p>'
  for (let count = 1; views.length; count++) {
    const [{ pair, reverse, i }] = views.splice(randomInt(views.length), 1)
    const left = randomInt(2)
    if (left) pair.reverse()
    key.push({ count, reverse, i, enhanced: left ? 'left' : 'right' })
    html +=
      '<section><h2>View ' +
      count +
      '</h2>' +
      pair.map((url) => '<img src="' + url + '">').join(' ') +
      '<p><label>Left landmark <input></label> <label>Right landmark <input></label></p><p>Preference ' +
      ['Left', 'Right', 'Unsure']
        .map((label) => '<label><input type="radio" name="q' + count + '">' + label + '</label>')
        .join(' ') +
      '</p></section>'
  }
  // Never replace an existing randomization or an operator's scored file.
  const save = (name, data) => writeFile(resolve(out, name), data, { flag: 'wx', mode: 0o600 })
  await save('key.json', JSON.stringify({ study, results, metrics, key }, null, 2))
  await save('responses-template.json', JSON.stringify([blankPanel(study)], null, 2))
  await save('widths.csv', blankSurvey())
  await save('study.html', html + '</html>')
  console.log('Study saved in', out)
} finally {
  await browser?.close()
  await server.close()
}
