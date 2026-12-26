// Optional Chromium diagnostic for #33. Run after both builds, outside CI.
import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { chromium } from 'playwright'
import { preview } from 'vite'

const MiB = 1024 ** 2
const portable = process.argv.includes('--portable')
const viewport = { width: 390, height: 844 }
const warmupPairs = 3
const measuredPairs = 4
const tolerance = 2 * MiB

// Keep counters, never references to canvases or contexts. Use locator.waitFor
// throughout, since waitForSelector would hand the test live ElementHandles.
function monitorContexts() {
  const seen = new WeakSet()
  const get = HTMLCanvasElement.prototype.getContext
  const counts = (window.inspectorCounts = { created: 0, lost: 0 })
  HTMLCanvasElement.prototype.getContext = function (...args) {
    const gl = get.apply(this, args)
    if (args[0] === 'webgl2' && gl && !seen.has(gl)) {
      seen.add(gl)
      counts.created++
      this.addEventListener('webglcontextlost', () => counts.lost++, { once: true })
    }
    return gl
  }
}

async function switchCourse(page, enhanced) {
  await page.click('[data-approach]')
  if (!enhanced) {
    await page.click('[data-pilot]')
    await page.click('[data-goals] summary')
    await page.click('[data-goal="hairpins"]')
    await page.click('[data-goal="climb"]')
  }
  await page.click('[data-build]')
  if (!enhanced) await page.click('[data-choose]')
  await page.locator('[data-preview]').waitFor()
  assert.equal(await page.isVisible('[data-evidence]'), enhanced)
  if (enhanced) assert.match(await page.innerText('[data-proximity]'), /7 mapped buildings/)
  const length = await page.locator('.rrb-stats b').first().textContent()
  await page.click('[data-driver]')
  const frame = page.locator('[data-frame] canvas[data-station]')
  await frame.waitFor()
  await page.locator('[data-scrub]').fill(enhanced ? '936' : '400')
  if (enhanced) {
    await page.click('[data-reverse]')
    await frame.waitFor()
  }
  await page.click('[data-back]')
  await page.locator('[data-build]').waitFor()
  await page.waitForFunction(() => inspectorCounts.created === inspectorCounts.lost)
  return length
}

async function snapshot(page, session) {
  await session.send('HeapProfiler.collectGarbage')
  const { usedSize, backingStorageSize } = await session.send('Runtime.getHeapUsage')
  const { nodes, jsEventListeners } = await session.send('Memory.getDOMCounters')
  const counts = await page.evaluate(() => ({
    ...window.inspectorCounts,
    canvases: document.querySelectorAll('[data-frame] canvas').length,
  }))
  assert.equal(counts.canvases, 0)
  assert.equal(page.workers().length, 0)
  return { heap: usedSize, backing: backingStorageSize, nodes, jsEventListeners, ...counts }
}

// Compare like routes after warm-up. A spread is deliberately sensitive to
// growth and to a one-off retained allocation. Report both pools separately.
function spread(samples) {
  const range = (key) => {
    const values = samples.map((row) => row[key])
    return Math.max(...values) - Math.min(...values)
  }
  const heap = range('heap'),
    backing = range('backing')
  return { heap, backing, withinTolerance: Math.max(heap, backing) <= tolerance }
}

async function inspect(browser, url) {
  const page = await browser.newPage({ viewport, hasTouch: true, serviceWorkers: 'block' })
  const session = await page.context().newCDPSession(page)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(60000)
  await page.context().route('**/*', (route) => {
    const path = route.request().url()
    if (portable && path === url)
      return route.fulfill({ path: 'dist/Relate-Rally.html', contentType: 'text/html' })
    return !portable && path.startsWith(url) ? route.continue() : route.abort()
  })
  await page.addInitScript(monitorContexts)
  await page.goto(url)
  for (const selector of ['#settings', '[data-val=low]', '#dismiss', '.new']) await page.click(selector)

  const samples = []
  let created = 0
  for (let pair = 0; pair < warmupPairs + measuredPairs; pair++) {
    for (const enhanced of [true, false]) {
      const length = await switchCourse(page, enhanced)
      const row = await snapshot(page, session)
      assert.ok(row.created > created, 'No new driver view')
      created = row.created
      samples.push({ pair, enhanced, length, ...row })
    }
  }
  const steady = samples.filter((s) => s.pair >= warmupPairs)
  const summit = steady.filter((s) => s.enhanced)
  const standard = steady.filter((s) => !s.enhanced)
  assert.notEqual(summit[0].length, standard[0].length, 'Expected distinct stages')
  for (const group of [summit, standard]) assert.equal(new Set(group.map((s) => s.length)).size, 1)

  // Negative control in this disposable browser only. Use the same detector
  // for the actual course switches and for a known 12 MiB retained array.
  const last = standard.at(-1)
  await page.evaluate(() => {
    window.deliberateRetention = new Uint8Array(12 * 1024 ** 2).fill(1)
  })
  const held = await snapshot(page, session)
  await page.evaluate(() => {
    delete window.deliberateRetention
  })
  const released = await snapshot(page, session)
  const injected = spread([last, held])
  const recovery = spread([last, released])
  const report = {
    portable,
    viewport,
    quality: 'low',
    cpu: cpus()[0].model,
    browser: browser.version(),
    warmupPairs,
    measuredPairs,
    tolerance,
    samples,
    summit: spread(summit),
    standard: spread(standard),
    injected,
    recovery,
  }
  console.log(JSON.stringify(report, null, 2))
  assert.deepEqual(errors, [])
  assert.equal(injected.withinTolerance, false, 'Missed intentional retention')
  assert.ok(held.backing - last.backing >= 11 * MiB)
  assert.ok(recovery.withinTolerance, 'Test allocation did not clear')
  assert.ok(report.summit.withinTolerance && report.standard.withinTolerance, 'Inspect retained page memory')
}

const server = await preview({ logLevel: 'silent', preview: { host: '127.0.0.1', port: 4173, open: false } })
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader'],
  })
  await inspect(browser, server.resolvedUrls.local[0])
} finally {
  await browser?.close()
  await server.close()
}
