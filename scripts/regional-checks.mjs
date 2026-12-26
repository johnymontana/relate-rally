// Manual, networked experiment. No service traffic in the CI suite.
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { approach } from '../src/geo/m70.js'

const areas = {
  Turini: approach,
  'US forest, Mount Hood': [-121.791, 45.289, -121.743, 45.31],
  'Dense town, Sospel': [7.442, 43.873, 7.455, 43.882],
  'Flat farm roads, Flevoland': [5.54, 52.45, 5.575, 52.47],
  'Sparse roads, Iceland': [-18.11, 65.125, -18.064, 65.147],
}
const server = await createServer({
  server: { host: '127.0.0.1', port: 4180, hmr: false },
  logLevel: 'error',
})
await server.listen()
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
  console.log('Chromium', browser.version(), new Date().toISOString())
  for (const [name, bounds] of Object.entries(areas)) {
    const page = await browser.newPage()
    try {
      // Start with only the origin and modules required for the experiment.
      await page.route('**/regional-probe', (r) =>
        r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Regional check</title>' }),
      )
      await page.goto(server.resolvedUrls.local[0] + 'regional-probe')
      const stats = await page.evaluate(async (bounds) => {
        const { build, extent } = await import('/src/geo/build.js')
        const { courseGeo } = await import('/src/drive.js')
        const { calibrate } = await import('/src/geo/references.js')
        const { courseFacts } = await import('/src/graph/facts.js')
        const { compilePilot } = await import('/src/geo/m70.js')
        const { summit } = await import('/src/geo/summit-data.js')
        const { refineBuildings } = await import('/src/geo/proximity.js')
        const { report } = await import('/src/geo/providers.js')
        const [w, s, e, n] = bounds
        const signal = new AbortController().signal
        const preferences = { distance: 2000, elevation: 'any', surface: 'any', difficulty: 'any' }
        const ring = [
          [w, s],
          [w, n],
          [e, n],
          [e, s],
        ]
        const c = await build(ring, { signal, preferences })
        const geo = courseGeo(c)
        calibrate(c, geo)
        let pilot = c.pack && compilePilot(c, geo, summit)
        if (pilot) pilot = await refineBuildings(pilot, geo, summit.buildings, signal)
        c.facts = courseFacts({ ...c, id: 'compare' }, geo, pilot)
        const { checkGrid } = await import('/scripts/regional-raster.js')
        let comparison
        if (c.delivery?.some((r) => r.id === 'USGS 3DEP' && r.failure)) {
          // Diagnostic only. A second, longer request cannot affect the chosen course.
          const { highResolution } = await import('/src/geo/sources.js')
          const { resolveProviders } = await import('/src/geo/providers.js')
          const area = extent(ring, 350)
          const product = resolveProviders(area).terrain[0]
          const start = performance.now()
          try {
            const dem = await highResolution(area, AbortSignal.timeout(40000), product)
            comparison = { ...(await checkGrid(geo, dem, signal)), grid: dem.data.length }
          } catch (e) {
            comparison = { error: product.failure ?? e.message }
          }
          Object.assign(comparison, { bytes: product.bytes, ms: Math.round(performance.now() - start) })
        }
        return {
          comparison,
          ...(await checkGrid(geo, c.terrain, signal)),
          version: c.pack?.version ?? c.roadDate ?? null,
          ...report(c),
          delivery: c.delivery,
        }
      }, bounds)
      console.log(JSON.stringify({ name, bounds, ...stats }))
    } catch (e) {
      console.log(JSON.stringify({ name, bounds, error: e.message.split('\n')[0] }))
      process.exitCode = 1
    } finally {
      await page.close()
    }
    await new Promise((resolve) => setTimeout(resolve, 2200))
  }
} finally {
  await browser?.close()
  await server.close()
}
