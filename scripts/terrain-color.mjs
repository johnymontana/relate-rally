// Local SwiftShader diagnostics, never part of timing or CI.
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const out = resolve(process.argv[2] || 'dist/terrain-color')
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
  const results = await page.evaluate(async () => {
    const { buildStage } = await import('/src/geo/index.js')
    const { approach, compilePilot } = await import('/src/geo/m70.js')
    const pack = (await import('/src/geo/m70.json')).default
    const { project, Road, Drive } = await import('/src/drive.js')
    const { driver } = await import('/scripts/driver.js')
    const { buildGraph } = await import('/src/graph/index.js')
    const { prefs } = await import('/src/ui.js')
    const { screen } = await import('/src/graphics.js')
    const { world } = await import('/src/world.js')
    const [w, s, e, n] = approach
    const signal = new AbortController().signal
    const course = await buildStage(
      [
        [w, s],
        [w, n],
        [e, n],
        [e, s],
      ],
      { preferences: { surface: 'asphalt', elevation: 'uphill' } },
    )
    const { refineBuildings } = await import('/src/geo/proximity.js')
    const { planAerial, loadAerial } = await import('/src/geo/aerial.js')
    const geo = project(course.route)
    const pilot = await refineBuildings(
      compilePilot(course, geo, pack),
      geo,
      pack.buildings,
      signal,
      undefined,
      course.terrain,
    )
    const plan = planAerial(pilot.aerialTiles)
    const aerial = await loadAerial(plan, { signal, limit: 1024 * 1024 })
    const graph = await buildGraph({ ...course, id: 'terrain-check', pilot, points: geo.points })
    const road = new Road(graph, course.surface)
    const geometry = JSON.stringify(graph.points)
    window.study = async (quality, mode) => {
      prefs.quality = quality
      const view = screen(document.body)
      const { scene, renderer, camera } = view
      camera.far = quality === 'low' ? 475 : 775
      camera.updateProjectionMatrix()
      const selected = {
        ...course,
        imagery: mode === 'none' ? null : course.imagery,
        aerial: mode === 'fine' ? aerial : null,
      }
      const draw = await world(scene, road, geo, selected)
      const gl = renderer.getContext(),
        pixel = new Uint8Array(4)
      const frames = [],
        times = []
      const materials = new Set(),
        geometries = new Set()
      scene.traverse((o) => {
        if (o.geometry) geometries.add(o.geometry)
        if (o.material) for (const m of [o.material].flat()) materials.add(m)
      })
      let geometryFreed = 0,
        materialFreed = 0
      for (const g of geometries) g.addEventListener('dispose', () => geometryFreed++)
      for (const m of materials) m.addEventListener('dispose', () => materialFreed++)
      const bytes = [...materials].reduce((n, m) => n + (m.userData.aerialBytes || 0), 0)
      if ((mode === 'none') !== (bytes === 0)) throw Error('Incorrect image mode')
      const pose = (m) => {
        const p = road.at(m),
          q = road.at(m + 12)
        camera.position.set(p.x, p.y + 1.45, p.z)
        camera.lookAt(q.x, q.y + 1.18, q.z)
        draw(m)
        renderer.render(scene, camera)
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      }
      for (const m of [874, 924, 955, 991, 1024, 1063]) {
        pose(m)
        frames.push(renderer.domElement.toDataURL('image/jpeg', 0.92))
      }
      for (let i = 0; i < 20; i++) {
        const start = performance.now()
        pose(924 + i * 5)
        times.push(performance.now() - start)
      }
      const car = new Drive(road)
      let input,
        ticks = 0
      const splits = []
      while (car.s < road.length && ticks < 28800) {
        if (ticks % 6 === 0) input = driver(car)
        car.step(input, 1 / 120)
        ticks++
        if (car.s >= graph.splits[splits.length]) splits.push(ticks)
      }
      if (car.s !== road.length || geometry !== JSON.stringify(graph.points)) throw Error('Driving changed')
      const info = { ...renderer.info.memory }
      times.sort((a, b) => a - b)
      view.close()
      if (geometryFreed !== geometries.size || materialFreed !== materials.size)
        throw Error('Retained scene resources')
      return {
        frames,
        ticks,
        splits,
        geometryFreed,
        materialFreed,
        bytes,
        info,
        median: (times[9] + times[10]) / 2,
        p95: times[18],
        times,
      }
    }
    window.done = () => graph.close()
    return { tiles: pilot.aerialTiles.length, vertices: geo.points.length }
  })
  console.log(results)
  const records = []
  for (const mode of ['none', 'base', 'fine'])
    for (const quality of ['low', 'high']) {
      const { frames, ...record } = await page.evaluate(([q, m]) => window.study(q, m), [quality, mode])
      for (const [i, frame] of frames.entries())
        await writeFile(
          resolve(out, [mode, quality, i].join('-') + '.jpg'),
          Buffer.from(frame.split(',')[1], 'base64'),
        )
      if (records.length) {
        assert.equal(record.ticks, records[0].ticks)
        assert.deepEqual(record.splits, records[0].splits)
      }
      if (mode === 'fine')
        assert.ok(record.bytes > records.find((r) => r.quality === quality && r.mode === 'base').bytes)
      records.push({ quality, mode, ...record })
      console.log(
        quality,
        mode,
        record.bytes,
        record.median,
        record.geometryFreed,
        record.materialFreed,
        record.info,
      )
      assert.deepEqual(errors, [])
    }
  await page.evaluate(() => window.done())
  await writeFile(resolve(out, 'metrics.json'), JSON.stringify({ results, records }, null, 2))
} finally {
  await browser?.close()
  await server.close()
}
