// Optional, local measurements. Keep host-dependent numbers out of CI.
import { stat } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { cpus, platform, arch } from 'node:os'
import { chromium } from 'playwright'
import { preview } from 'vite'
import fixture from '../tests/fixtures/turini.json' with { type: 'json' }
import { sampleFrames } from './sample-frames.mjs'

import { selectLong, longRing, longWants } from './long-stage.mjs'

const long = process.argv.includes('--long')
const constrained = process.argv.includes('--constrained')
const viewport = { width: 390, height: 844 }
const repeats = 5
const targetMs = 3000

// Count completed local responses, including worker requests. Playwright
// interception disables HTTP caching, so use the preview server for this.
let traffic
function beginPhase() {
  traffic = { requests: 0, bodyBytes: 0, spatialLoads: 0 }
  return traffic
}
function recordTransfer(req, response) {
  const phase = traffic
  if (!phase) return
  // Count encoded response bodies even when Vite streams compressed
  // chunks without Content-Length. Install before compression middleware.
  for (const method of ['write', 'end']) {
    const original = response[method]
    response[method] = function (chunk, encoding) {
      if (chunk && typeof chunk !== 'function') {
        phase.bodyBytes +=
          typeof chunk === 'string'
            ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined)
            : chunk.byteLength
      }
      return original.apply(this, arguments)
    }
  }
  response.on('finish', () => {
    phase.requests++
    if (response.statusCode === 304) return
    if (/\/relate_geo_web_bg-[^/]+\.wasm$/.test(req.url)) phase.spatialLoads++
  })
}

async function measure(browser, url, portable, summit) {
  const page = await browser.newPage({ viewport, hasTouch: true, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(60000)
  // Keep the single-file check strictly offline after serving its HTML.
  if (portable)
    await page
      .context()
      .route('**/*', (route) =>
        route.request().url() === url
          ? route.fulfill({ path: 'dist/Relate-Rally.html', contentType: 'text/html' })
          : route.abort(),
      )
  const startup = beginPhase()
  if (portable) {
    startup.requests = 1
    startup.bodyBytes = (await stat('dist/Relate-Rally.html')).size
  }
  const session = await page.context().newCDPSession(page)
  const start = performance.now()
  await page.goto(url)
  await page.waitForSelector('#settings')
  const menuMs = Math.round(performance.now() - start)
  if (constrained)
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'deviceMemory', { value: 2, configurable: true }),
    )
  await page.click('#settings')
  await page.click('[data-val=low]')
  await page.click('#dismiss')
  await page.click('.new')
  if (long) await selectLong(page, summit)
  else {
    await page.click('[data-approach]')
    if (!summit) await page.click('[data-pilot]')
  }
  const samples = []
  for (let i = 0; i <= repeats; i++) {
    if (i) await page.click('[data-back]')
    await page.waitForSelector('[data-build]:visible')
    const served = beginPhase()
    const before = await page.evaluate(() => {
      const start = performance.now()
      document.querySelector('[data-build]').click()
      return start
    })
    const ready = await page.waitForFunction(() => {
      const shown = (selector) => document.querySelector(selector)?.getClientRects().length
      return (shown('[data-preview]') || shown('.rrb-error')) && performance.now()
    })
    const previewMs = Math.round((await ready.jsonValue()) - before)
    assert.equal(await page.isVisible('.rrb-error'), false, await page.textContent('.rrb-error'))
    assert.deepEqual(
      await page.locator('.rrb-stats b').allTextContents(),
      long
        ? ['3.49 km', 'uphill', 'asphalt', '284 m', '39', 'hard']
        : [
            (fixture.stages.m70.lengthMm / 1e6).toFixed(2) + ' km',
            'uphill',
            'asphalt',
            '143 m',
            '21',
            'hard',
          ],
    )
    assert.equal(await page.isVisible('[data-evidence]'), summit)
    if (summit) assert.match(await page.innerText('[data-proximity]'), /7 mapped buildings within 100 m/)
    if (constrained) assert.match(await page.textContent('[data-providers]'), /Reduced image detail/)
    await page.requestGC()
    const { usedSize, backingStorageSize } = await session.send('Runtime.getHeapUsage')
    samples.push({ previewMs, served, pageHeapBytes: usedSize, pageBackingBytes: backingStorageSize })
  }
  const cameraTransfers = beginPhase()
  const camera = await sampleFrames(page, long ? 2874 : 874)
  const renderer = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  })
  assert.deepEqual(errors, [])
  assert.equal(samples[0].served.spatialLoads, Number(!portable && summit))
  assert.ok(startup.bodyBytes > 0)
  if (portable)
    assert.equal(
      samples.reduce((n, s) => n + s.served.bodyBytes, 0),
      0,
    )
  else assert.ok(samples[0].served.bodyBytes > 0)
  await page.close()
  const [first, ...warm] = samples
  const sorted = warm.map((s) => s.previewMs).sort((a, b) => a - b)
  const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1]
  return {
    build: portable ? 'portable' : 'web',
    summit,
    renderer,
    menuMs,
    startup,
    cameraTransfers,
    first,
    warm,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    misses: sorted.filter((ms) => ms >= targetMs).length,
    camera,
  }
}

const server = await preview({
  logLevel: 'silent',
  preview: {
    headers: { 'Cache-Control': 'public, max-age=600' },
    host: '127.0.0.1',
    port: 4173,
    open: false,
  },
})
server.httpServer.prependListener('request', recordTransfer)
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    // Send any external web requests to a closed local port. Keep the
    // local server accessible to both the page and its workers.
    proxy: { server: 'http://127.0.0.1:1', bypass: '127.0.0.1' },
    args: ['--enable-unsafe-swiftshader'],
  })
  const results = []
  for (const portable of [false, true])
    for (const summit of [false, true])
      results.push(await measure(browser, server.resolvedUrls.local[0], portable, summit))
  const { seed, osm, inputs, preferences, ring } = fixture
  console.log(
    JSON.stringify(
      {
        cpu: cpus()[0].model,
        platform: platform(),
        arch: arch(),
        chromium: browser.version(),
        viewport,
        quality: 'low',
        seed,
        osm,
        inputs,
        constrained,
        preferences: long ? longWants : preferences,
        ring: long ? longRing : ring,
        repeats,
        targetMs,
        results,
      },
      null,
      2,
    ),
  )
} finally {
  await browser?.close()
  await server.close()
}
