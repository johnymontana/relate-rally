// Render a flat identity colour on the hotel. Leave the rest of the scene
// and its depth buffer intact. Compare fragment counts to the saved model.
import { createServer } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const server = await createServer({ server: { host: '127.0.0.1', port: 5189 } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } })
  const origin = server.resolvedUrls.local[0]
  await page.route('**/*', (r) =>
    r.request().url() === origin
      ? r.fulfill({ contentType: 'text/html', body: '<body style="margin:0"></body>' })
      : r.request().url().startsWith(origin)
        ? r.continue()
        : r.abort(),
  )
  await page.goto(origin)
  const rows = await page.evaluate(async () => {
    const { buildStage } = await import('/src/geo/index.js')
    const { approach, compilePilot, reversePilot } = await import('/src/geo/m70.js')
    const pack = (await import('/src/geo/m70.json')).default
    const { courseGeo, Road } = await import('/src/drive.js')
    const { calibrate } = await import('/src/geo/references.js')
    const { refineBuildings } = await import('/src/geo/proximity.js')
    const { courseFacts, reverseFacts } = await import('/src/graph/facts.js')
    const { reverseSurfaces } = await import('/src/graph/course.js')
    const { buildGraph } = await import('/src/graph/index.js')
    const { prefs } = await import('/src/ui.js')
    const { screen } = await import('/src/graphics.js')
    const { world } = await import('/src/world.js')
    const { MeshBasicMaterial, DoubleSide } = await import('/node_modules/three/build/three.module.js')
    const [w, s, e, n] = approach
    const course = await buildStage(
      [
        [w, s],
        [w, n],
        [e, n],
        [e, s],
      ],
      { preferences: { surface: 'asphalt', elevation: 'uphill' } },
    )
    const geo = courseGeo(course)
    calibrate(course, geo)
    const pilot = await refineBuildings(
      compilePilot(course, geo, pack),
      geo,
      pack.buildings,
      new AbortController().signal,
      undefined,
      course.terrain,
    )
    const facts = courseFacts({ ...course, id: 'sight' }, geo, pilot)
    const rows = []
    for (const reverse of [false, true]) {
      prefs.quality = 'low'
      const g = await buildGraph({
        ...course,
        id: 'sight',
        points: reverse ? geo.points.toReversed() : geo.points,
        surfaceSpans: reverse ? reverseSurfaces(course.surfaceSpans) : course.surfaceSpans,
        pilot: reverse ? reversePilot(pilot) : pilot,
        facts: reverse ? reverseFacts(facts) : facts,
      })
      const road = new Road(g, course.surface)
      const view = screen(document.body)
      try {
        const { scene, renderer, camera } = view
        const draw = await world(scene, road, geo, course)
        const hotel = scene.getObjectByName('BATIMENT0000000328055978')
        const paint = new MeshBasicMaterial({
          color: 0xff00ff,
          fog: false,
          toneMapped: false,
          side: DoubleSide,
        })
        hotel.traverse((o) => {
          if (o.isMesh) o.material = paint
        })
        const gl = renderer.getContext()
        const pixels = new Uint8Array(4 * gl.drawingBufferWidth * gl.drawingBufferHeight)
        for (const m of [850, 874, 924, 936, 955, 991, 999, 1024, 1063]) {
          const pos = reverse ? g.length - m : m,
            p = road.at(pos)
          camera.position.set(p.x, p.y + 1.45, p.z)
          camera.rotation.set(p.slope - 0.062, -p.h, 0, 'YXZ')
          draw(pos)
          renderer.render(scene, camera)
          gl.readPixels(
            0,
            0,
            gl.drawingBufferWidth,
            gl.drawingBufferHeight,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            pixels,
          )
          let count = 0
          for (let i = 0; i < pixels.length; i += 4)
            if (pixels[i] > 245 && pixels[i + 1] < 10 && pixels[i + 2] > 245) count++
          const window = g.geography.sightLines.find((v) => v.start <= pos && v.end > pos)
          rows.push({ reverse, m, model: window?.state ?? 'none', pixels: count })
        }
      } finally {
        view.close()
        g.close()
      }
    }
    return rows
  })
  console.table(rows)
  const visible = rows.filter((r) => r.model === 'visible')
  assert.ok(visible.some((r) => r.reverse) && visible.some((r) => !r.reverse))
  assert.ok(
    visible.every((r) => r.pixels > 0),
    'An estimated window has no rendered hotel pixels',
  )
} finally {
  await browser?.close()
  await server.close()
}
