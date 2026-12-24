// Run after npm run build. Optional CHROMIUM_PATH picks a system browser.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
const server = await preview({ preview: { host: '127.0.0.1', port: 4173, open: false } })
let browser
try {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.text().includes('Shader Error')) errors.push(m.text())
  })
  page.setDefaultTimeout(60000)
  const url = server.resolvedUrls.local[0]
  await page.route('**/*', (r) => {
    if (process.argv.includes('--portable')) {
      if (r.request().url() === url)
        return r.fulfill({ path: 'dist/Relate-Rally.html', contentType: 'text/html' })
      return r.abort()
    }
    return r.request().url().startsWith(url) ? r.continue() : r.abort()
  })
  await page.goto(url)
  assert.equal(await page.locator('h1').textContent(), 'Col de Turini')
  await page.click('[data-go=garage]')
  for (const [index, livery] of ['Shortest Path', 'Spanning Tree', 'Euler Circuit'].entries()) {
    if (index) await page.locator('.swatches button').nth(index).click()
    await page.getByRole('img', { name: new RegExp(livery) }).waitFor()
  }
  await page.click('#choose')
  await page.click('#next')
  assert.equal(await page.locator('h1').textContent(), 'Camp d’Argent')
  await page.click('#detail')
  await page.waitForSelector('.diagram')
  await page.click('#dismiss')
  await page.click('#settings')
  await page.click('[data-val=low]')
  await page.click('#dismiss')
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.tap('.new')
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
  await page.tap('[data-reverse]')
  assert.equal(await stats.nth(1).textContent(), 'uphill')
  await page.fill('[aria-label="Course name"]', 'Smoke run')
  await page.tap('[data-save]')
  await page.waitForFunction(() => document.querySelector('h1')?.textContent === 'Smoke run')
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.counter b')?.textContent === '05')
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
  const gas = await page.locator('[data-control=gas]').boundingBox()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: gas.x + 12, y: gas.y + 12 }],
  })
  await page.waitForFunction(() => Number(document.getElementById('kmh')?.textContent) > 5)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await page.tap('#pause')
  await page.tap('#restart')
  await page.tap('#pause')
  await page.tap('#exit')
  await page.waitForSelector('#start')
  assert.deepEqual(errors, [])
  console.log(
    'Offline menu, three garage liveries, settings, Cypher routing, preferences, reverse, save, reload, mixed surfaces, touch driving and restart passed.',
  )
} finally {
  await browser?.close()
  await server.close()
}
