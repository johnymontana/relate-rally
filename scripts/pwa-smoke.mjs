import assert from 'node:assert/strict'

async function ready(page) {
  await page.waitForSelector('#install:is([data-state=ready], [data-state=failed], [data-state=unsupported])')
  assert.equal(await page.getAttribute('#install', 'data-state'), 'ready')
  assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state), 'activated')
}

// Start with an empty origin. Warm only the menu, then close it to discard
// the loaded modules, graphics, route data and in-memory WebAssembly cache.
export async function pwaChecks(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 667, height: 375 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    context.setDefaultTimeout(60000)
    const errors = []
    context.on('weberror', (event) => errors.push(event.error().message))
    // Routing disables Chromium's HTTP cache. Allow only the local preview
    // during setup and deny even that server after the first tab closes.
    let online = true, truncate = true
    await context.route('**/*', (route) => {
      const request = route.request().url()
      if (!online || !request.startsWith(url)) return route.abort()
      if (truncate && request === url + 'pikes/terrain.dem')
        return route.fulfill({ status: 200, contentType: 'application/octet-stream', body: 'truncated' })
      return route.continue()
    })
    const first = await context.newPage()
    await first.goto(url)
    // A damaged response with a successful HTTP status must still fail installation.
    await first.waitForSelector('#install[data-state=failed]')
    await first.tap('#install')
    truncate = false
    await first.tap('#retry-download')
    await ready(first)
    assert.match(await first.innerText('#offline-panel'), /Ready offline/)
    await first.close()
    online = false
    await context.setOffline(true)

    const page = await context.newPage()
    const response = await page.goto(url)
    assert.ok(response.fromServiceWorker(), 'Offline navigation must be served by the installed worker')
    await ready(page)
    assert.equal(await page.evaluate(() => navigator.onLine), false)
    assert.equal(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL), new URL('sw.js', url).href)
    assert.equal(await page.textContent('h1'), 'Malmö Harbour')
    const keys = await page.evaluate(async () => {
      const urls = []
      for (const name of await caches.keys()) {
        if (!name.startsWith('relate-rally-pwa-')) continue
        const cache = await caches.open(name)
        for (const request of await cache.keys()) urls.push(request.url)
      }
      return urls
    })
    assert.ok(keys.length && keys.every((key) => key.startsWith(url)))
    assert.ok(keys.some((key) => new URL(key).pathname === '/pikes/terrain.dem'))
    assert.ok(!keys.some((key) => /m70-ortho\.bin|Relate-Rally\.html/.test(key)))
    assert.equal(await page.evaluate(() => fetch('/unrelated.json').then(() => true, () => false)), false)

    await page.tap('#start')
    await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
    const gas = await page.locator('[data-control=gas]').boundingBox()
    const touch = await context.newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: gas.x + gas.width / 2, y: gas.y + gas.height / 5 }],
    })
    await page.waitForFunction(() => Number(document.querySelector('#kmh')?.textContent) > 5)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    await page.tap('#pause')
    await page.tap('#exit')

    // The builder, its worker and the local terrain were never opened online.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.tap('.new')
    await page.tap('[data-build]')
    await page.waitForSelector('[data-preview]:visible, .rrb-error:visible')
    assert.equal(await page.locator('.rrb-error:visible').count(), 0, await page.textContent('.rrb-error'))
    assert.match(await page.innerText('[data-source]'), /LiDAR/)
    assert.match(await page.innerText('[data-network] span'), /Relate · .+ links · .+ routes? scored/)
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
