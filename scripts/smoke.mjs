import { linkedDisplay, malmoDisplay } from './hud.mjs'
import { correctionChecks } from './corrections.mjs'
import { practiceChecks } from "./practice.mjs"
import { infrastructureChecks } from './infrastructure.mjs'
import { crossingChecks } from './crossings.mjs'
import { fitChecks } from './fit.mjs'
import { checkAerial } from './aerial.mjs'
import { trackChecks } from './tracks.mjs'
import { pinChecks } from './pins.mjs'
import { checkClearance } from './widths.mjs'
import { offlineChecks } from './offline.mjs'
import { pwaChecks } from './pwa-smoke.mjs'
import { legacyCourse } from './legacy.mjs'
import { basicInspector, driverInspector, inspectSaved } from './inspector.mjs'
// Run after npm run build. Optional CHROMIUM_PATH picks a system browser.
import { chromium } from 'playwright'
import { settingsChecks, drivingChecks, drivingDefaultsChecks } from './phone.mjs'
import { preview } from 'vite'
import assert from 'node:assert/strict'
const server = await preview({ preview: { host: '127.0.0.1', port: 4173, open: false } })
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader'],
  })
  await offlineChecks(browser)
  console.log('Offline upgrade, compatible records, quota rollback and shared asset deletion passed.')
  // Preserve the uncached network and worker budget checks in the main suite.
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true, serviceWorkers: 'block' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.text().includes('Shader Error')) errors.push(m.text())
  })
  page.setDefaultTimeout(60000)
  const url = server.resolvedUrls.local[0]
  const perPage = process.argv.includes('--portable') ? 0 : 1
  let engineLoads = 0,
    localLoads = 0,
    spatialLoads = 0
  page.on('request', (request) => {
    if (/\/relate_bg-[^/]+\.wasm$/.test(request.url())) engineLoads++
    if (/\/relate_geo_local_bg-[^/]+\.wasm$/.test(request.url())) localLoads++
    if (/\/relate_geo_web_bg-[^/]+\.wasm$/.test(request.url())) spatialLoads++
  })
  await page.route('**/*', (r) => {
    if (process.argv.includes('--portable')) {
      if (r.request().url() === url)
        return r.fulfill({ path: 'dist/Relate-Rally.html', contentType: 'text/html' })
      return r.abort()
    }
    return r.request().url().startsWith(url) ? r.continue() : r.abort()
  })
  await page.goto(url)
  assert.equal(await page.locator('h1').textContent(), 'Malmö Harbour')
  assert.equal(await page.locator('#install, link[rel=manifest]').count(), 2 * perPage)
  await page.click('#detail')
  await page.waitForSelector(".diagram image")
  assert.match(await page.innerText('#modal'), /Malmö Centralstation.*Neo4j.*Turning Torso/)
  assert.match(await page.innerText('[data-bests]'), /Personal best · Revised/)
  await page.click('#infoRace')
  await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
  await malmoDisplay(page)
  await page.tap('#pause')
  await page.tap('#exit')
  // Settings checks reload the page once to exercise saved classic choices.
  assert.equal(engineLoads, perPage)
  engineLoads = 0
  await drivingDefaultsChecks(page)
  await page.click('#next')
  assert.equal(await page.locator('h1').textContent(), 'Pikes Peak')
  await page.setViewportSize({ width: 320, height: 568 })
  const hill = await page.locator('.focus .stage-details span').last().boundingBox()
  assert.ok(hill.x + hill.width <= 320, 'winter details should fit the phone display')
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.click('[data-go=garage]')
  for (const [index, livery] of ['Shortest Path', 'Spanning Tree', 'Euler Circuit', 'Snowflake Graph'].entries()) {
    if (index) await page.locator('.swatches button').nth(index).click()
    await page.getByRole('img', { name: new RegExp(livery) }).waitFor()
  }
  await page.click('#choose')
  assert.match(await page.innerText('.focus'), /snow & ice/i)
  await page.click('#detail')
  await page.waitForSelector('#fit-arctic')
  assert.ok(await page.isDisabled('#fit-arctic'))
  assert.match(await page.innerText('[data-bests]'), /Personal best · Revised/)
  assert.match(await page.innerText('#modal'), /Glen Cove.*Devil’s Playground/)
  await page.click('#infoRace')
  await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
  assert.equal(await page.textContent('#surface'), 'snow')
  await linkedDisplay(page)
  assert.equal(await page.getAttribute('#surface', 'data-altitude'), '2863 m')
  assert.match(await page.textContent('#remaining'), /19[.]75 km left.*2863 m/)
  await page.tap('#pause')
  await page.tap('#exit')
  console.log('Pikes Peak Hill Climb, Arctic setup, driving defaults and saved overrides passed.')
  await page.click('#next')
  assert.equal(await page.locator('h1').textContent(), 'Col de Turini')
  await page.click('#next')
  assert.equal(await page.locator('h1').textContent(), 'Camp d’Argent')
  await page.click('#detail')
  await page.waitForSelector('.diagram')
  await page.click('#dismiss')
  await page.click('#settings')
  await page.click('[data-val=low]')
  await page.setViewportSize({ width: 390, height: 844 })
  await settingsChecks(page)
  await page.click('#dismiss')
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.tap('.new')
  // Intercept the fixture before it can reach any external map provider.
  const submitted = []
  await page.route('https://nominatim.openstreetmap.org/search?*', async (route) => {
    const request = route.request()
    submitted.push([
      request.method(),
      Object.fromEntries(new URL(request.url()).searchParams),
      request.postData(),
    ])
    await route.fulfill({ json: [], headers: { 'access-control-allow-origin': '*' } })
  })
  const search = page.getByRole('search').locator('input')
  await search.fill('Synthetic location')
  await search.blur()
  assert.deepEqual(submitted, [])
  await search.press('Enter')
  await page.getByText(/No places found/).waitFor()
  assert.deepEqual(submitted, [['GET', { q: 'Synthetic location', format: 'jsonv2', limit: '5' }, null]])
  await search.fill('')
  await search.blur()
  async function generate() {
    await page.tap('[data-build]')
    await page.waitForSelector('[data-preview]:visible, .rrb-error:visible')
    assert.equal(
      await page.locator('.rrb-error:visible').count(),
      0,
      await page.locator('.rrb-error').textContent(),
    )
  }
  const stats = page.locator('.rrb-stats b')
  for (const [key, value] of Object.entries({
    distance: '2000',
    elevation: 'uphill',
    surface: 'asphalt',
    difficulty: 'hard',
  })) {
    await page.selectOption('[data-' + key + ']', value)
  }
  // Compare first, cancel once and choose a different route with touch and keyboard.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.tap('[data-compare]')
  await page.tap('[data-build]')
  await page.waitForSelector('[data-comparison]:visible')
  const cards = page.locator('[data-route-index]')
  assert.ok((await cards.count()) >= 2)
  assert.equal(await cards.first().getAttribute('aria-pressed'), 'true')
  assert.match(await cards.nth(1).innerText(), /Shared/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await page.tap('[data-return]')
  assert.equal(await cards.count(), 0)
  await page.tap('[data-build]')
  await cards.nth(1).tap()
  assert.equal(await cards.first().getAttribute('aria-pressed'), 'false')
  assert.match(await page.innerText('[data-summary]'), /Planning cost/)
  await page.locator('[data-choose]').press('Enter')
  await page.waitForSelector('[data-preview]:visible')
  assert.match(await page.innerText('[data-match]'), /Route B/)
  assert.match(await page.textContent('[data-routing]'), /Original search/)
  assert.equal(await cards.count(), 0)
  await page.tap('[data-back]')
  await page.tap('[data-compare]')
  await page.setViewportSize({ width: 820, height: 1180 })
  await generate()
  assert.match(await page.locator('[data-source]').textContent(), /LiDAR/)
  assert.match(
    await page.locator('[data-network] span').textContent(),
    /Relate · 83 links · [1-9]\d+ routes scored/,
  )
  const [length, profile, surface, , , difficulty] = await stats.allTextContents()
  assert.ok(Math.abs(parseFloat(length) - 2) < 0.05)
  assert.deepEqual([profile, surface, difficulty], ['uphill', 'asphalt', 'hard'])
  assert.match(await page.locator('[data-match]').textContent(), /100% asphalt/)
  await page.tap('[data-back]')
  assert.equal(await page.inputValue('[data-difficulty]'), 'hard')
  await page.selectOption('[data-distance]', '2500')
  await page.selectOption('[data-elevation]', 'rolling')
  await page.selectOption('[data-surface]', 'gravel')
  await generate()
  const [secondLength, secondProfile] = await stats.allTextContents()
  assert.ok(Math.abs(parseFloat(secondLength) - 2.5) < 0.05)
  assert.equal(secondProfile, 'downhill')
  assert.match(await page.locator('[data-match]').textContent(), /rolling terrain.*70% asphalt · 30% gravel/)
  await page.locator('[data-reverse]').press('Enter')
  assert.equal(await stats.nth(1).textContent(), 'uphill')
  // Interception disables HTTP caching. Four plans and the main graph
  // must reuse one engine even when the browser cannot cache the binary.
  assert.equal(engineLoads, perPage)
  await page.fill('[aria-label="Course name"]', 'Smoke run')
  await page.locator('[data-save]').press('Enter')
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Smoke run')
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.counter b')?.textContent === '07')
  await page.click('#prev')
  assert.equal(await page.locator('h1').textContent(), 'Smoke run')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.tap('#detail')
  await page.waitForSelector('[data-course-summary]')
  assert.match(
    await page.locator('[data-course-summary]').textContent(),
    /Uphill · hard corners\s+70% asphalt · 30% gravel/,
  )
  await page.tap('#dismiss')
  await page.tap('#start')
  await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
  assert.match(await page.locator('#remaining').textContent(), /left · (asphalt|gravel)/)
  await drivingChecks(page)
  console.log('Precision pedals, practice shifts, interrupted touch, rotation and resume passed.')
  await page.tap('#pause')
  await page.tap('#restart')
  await page.tap('#pause')
  await page.tap('#exit')
  await page.waitForSelector('#start')
  // The opt-in pilot uses the normal polygon planner, then freezes its
  // local evidence in the same IndexedDB record as the course.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.tap('.new')
  assert.match(await page.innerText('[data-privacy]'), /Nominatim/)
  await page.tap('[data-approach]')
  assert.equal(await page.getAttribute('[data-pilot]', 'aria-pressed'), 'true')
  await page.tap('[data-pilot]')
  await page.tap('[data-goals] summary')
  for (const key of ['hairpins', 'climb', 'forest', 'villages', 'scenic'])
    await page.tap('[data-goal="' + key + '"]')
  await page.tap('[data-build]')
  await page.waitForSelector('[data-comparison]:visible')
  assert.equal(await cards.count(), 2)
  assert.match(await page.innerText('[data-proof]'), /Hairpins · 4/)
  assert.match(await page.innerText('[data-proof]'), /Village passes · unknown/)
  assert.match(await page.innerText('[data-proof]'), /checked after selection/)
  assert.match(await page.innerText('[data-proof]'), /IGN canopy estimate/)
  await page.tap('[data-highlight="climb"]')
  assert.equal(await page.getAttribute('[data-highlight="climb"]', 'aria-pressed'), 'true')
  assert.ok((await page.locator('.leaflet-overlay-pane path[stroke="#fff"]').count()) > 0)
  await page.tap('[data-choose]')
  await page.waitForSelector('[data-preview]:visible')
  await page.locator('[data-scrub]').fill('400')
  assert.match(await page.textContent('[data-goal-here]'), /Sustained climb/)
  const uphill = await page.textContent('[data-goal-result]')
  assert.match(uphill, /Sustained climb/)
  await page.tap('[data-reverse]')
  assert.notEqual(await page.textContent('[data-goal-result]'), uphill)
  await page.tap('[data-back]')
  await page.tap('[data-approach]')
  assert.equal(await page.getAttribute('[data-compare]', 'aria-pressed'), 'false')
  await page.tap('[data-pilot]')
  await page.tap('[data-compare]')
  await page.tap('[data-build]')
  await page.waitForSelector('[data-comparison]:visible')
  assert.equal(await cards.count(), 1)
  assert.match(await page.innerText('[data-search-budget]'), /No other qualifying routes/)
  await page.tap('[data-choose]')
  await page.waitForSelector('[data-preview]:visible')
  assert.equal(await page.isVisible('[data-evidence]'), false)
  await basicInspector(page)
  const controlLength = await stats.first().textContent()
  assert.equal(spatialLoads, 0)
  assert.equal(localLoads, 0)
  await page.tap('[data-back]')
  await page.tap('[data-compare]')
  await page.tap('[data-pilot]')
  const started = performance.now()
  await generate()
  const loadMs = Math.round(performance.now() - started)
  assert.match(await page.textContent('[data-providers]'), /OpenStreetMap.*1 linked place.*IGN LiDAR HD.*Vertical datum unverified.*IGN BD ORTHO/)
  assert.equal(await stats.first().textContent(), controlLength)
  assert.match(await page.innerText('[data-width]'), /5.5 m mapped/)
  assert.match(await page.innerText('[data-cover]'), /forest opening/)
  assert.match(await page.innerText('[data-proximity]'), /7 mapped buildings within 100 m/)
  assert.match(await page.innerText('[data-provenance]'), /12 m from centreline/)
  assert.equal(engineLoads, 2 * perPage)
  assert.equal(spatialLoads, perPage)
  assert.equal(localLoads, perPage)
  await page.tap('[data-back]')
  await generate()
  assert.match(await page.innerText('[data-proximity]'), /7 mapped buildings within 100 m/)
  assert.equal(engineLoads, 2 * perPage)
  assert.equal(spatialLoads, perPage)
  assert.equal(localLoads, perPage)
  const joins = spatialLoads
  await checkAerial(page)
  await page.tap('[data-pace-hint]')
  assert.match(await page.innerText('[data-turn]'), /Steep climb · (Left|Right)/)
  await page.locator('[data-scrub]').fill('850')
  assert.doesNotMatch(await page.textContent('[data-origin]'), /TRONROUT/)
  assert.match(await page.innerText('[data-view-model]'), /Terrain blocks/)
  await page.locator('[data-scrub]').fill('936')
  assert.match(await page.textContent('[data-origin]'), /IGN TRONROUT0000000074235239 · matched/)
  assert.match(await page.innerText('[data-view-model]'), /Facade may be visible/)
  assert.match(await page.innerText('[data-sight]'), /visibility unverified/)
  await page.tap('[data-landmark]')
  await page
    .getByText(/Hôtel-Restaurant Les Chamois/, { exact: false })
    .first()
    .waitFor()
  const range = await page.innerText('[data-landmark]')
  assert.match(range, /0.85 km–1.24 km/)
  assert.equal(Math.round(Number(await page.getAttribute('[data-inspector]', 'data-metre'))), 974)
  if (process.argv.includes('--benchmark')) {
    const { sampleFrames } = await import('./sample-frames.mjs')
    const frames = await sampleFrames(page)
    console.log(JSON.stringify({ portable: process.argv.includes('--portable'), loadMs, ...frames }))
    await page.tap('[data-landmark]')
  }
  const inspected = await driverInspector(page)
  assert.match(await page.innerText('[data-pace-hint]'), /Steep descent/)
  assert.match(await page.innerText('[data-credits]'), /turini-[a-f0-9]{16}/)
  assert.match(await page.innerText('[data-credits]'), /BD ORTHO/)
  assert.match(await page.innerText('[data-share]'), /Surface evidence mapped .*estimated/)
  assert.match(await page.innerText('[data-share]'), /Forest [1-9].*open [1-9].*unknown cover [1-9]/)
  assert.match(await page.innerText('[data-quality]'), /estimated surface/)
  assert.match(await page.innerText('[data-height-source]'), /13.6 m/)
  assert.notEqual(await page.innerText('[data-landmark]'), range)
  assert.match(await page.innerText('[data-provenance]'), /12 m from centreline/)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.match(await page.innerText('[data-storage]'), /MiB of map data/)
  await page.fill('[aria-label="Course name"]', 'M70 pilot')
  await page.tap('[data-save]')
  await page.getByRole('heading', { name: 'M70 pilot' }).waitFor()
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.counter b')?.textContent === '08')
  await page.tap('#prev')
  await page.tap('#prev') // Saved stages follow the presets, newest first.
  await page.getByRole('heading', { name: 'M70 pilot' }).waitFor()
  await page.tap('#detail')
  assert.match(await page.innerText('[data-summit]'), /Les Chamois/)
  assert.match(await page.innerText('[data-summit]'), /12 m from centreline/)
  await page.tap('[data-ledger] summary')
  assert.match(await page.innerText('[data-ledger]'), /CDLA Permissive 2.0/)
  assert.match(await page.innerText('[data-ledger]'), /Roadside image/)
  assert.match(await page.innerText('[data-ledger]'), /2026-12-16.0/)
  await page.tap('#dismiss')
  // A saved, detailed stage must launch on a constrained device and still
  // contain the original evidence after racing with optional imagery off.
  await page.evaluate(() => Object.defineProperty(navigator, 'deviceMemory', { value: 1, configurable: true }))
  await page.tap('#start')
  await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
  await page.tap('#pause')
  await page.tap('#exit')
  await inspectSaved(page, inspected, /Image rendering off for memory/)
  await page.evaluate(() => delete navigator.deviceMemory)
  await legacyCourse(page)
  await checkClearance(page)
  console.log('Narrow-road remedy, shoulder, neutral bank and reverse passed.')
  console.log('Legacy stage, personal best, reverse inspection and race passed.')
  assert.equal(spatialLoads, joins)
  assert.equal(localLoads, perPage)
  await page.reload()
  await pinChecks(page)
  await page.reload()
  await trackChecks(page)
  await fitChecks(page)
  await crossingChecks(page)
  await infrastructureChecks(page)
  await practiceChecks(page)
  await correctionChecks(page)
  console.log('M70 corrections, undo, reversal, reload and explicit refresh passed.')
  console.log("Opt-in practice, no uploads and clearing coaching passed.")
  console.log("Camp infrastructure, reverse and offline projection passed.")
  console.log("Moulinet bridge, tunnel, return and reload passed.")
  console.log('Adaptive elevation comparison, reverse and saved profile passed.')
  console.log('Private GPX trim, review, no upload, sanitized save and race passed.')
  console.log('Pin placement, ordered locks, conflict, edit cancellation and offline pin reload passed.')
  console.log(
    'M70 baseline, spatial footprint join, section inspector, reverse, save, reload and race passed.',
  )
  assert.deepEqual(errors, [])
  if (!process.argv.includes('--portable')) {
    await page.close()
    await pwaChecks(browser, url)
    console.log('Fresh offline launch, touch driving and local course generation passed.')
  }
  console.log(
    'Offline menu, four garage liveries, settings, Cypher routing, preferences, reverse, save, reload, mixed surfaces, multi-touch, pressure, manual shifts, reverse gear, landscape controls and restart passed.',
  )
} finally {
  await browser?.close()
  await server.close()
}
