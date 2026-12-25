import assert from 'node:assert/strict'

// Explicitly mock both services so the synthetic search never leaves Chromium.
export async function checkClearance(page) {
  const headers = { 'access-control-allow-origin': '*' }
  await page.route('https://nominatim.openstreetmap.org/search?*', (route) =>
    route.fulfill({
      headers,
      json: [
        {
          name: 'Narrow pass',
          display_name: 'Narrow pass, Test area',
          lat: '44',
          lon: '6',
          boundingbox: ['43.99', '44.01', '5.99', '6.01'],
        },
      ],
    }),
  )
  await page.route('https://overpass-api.de/api/interpreter?*', (route) =>
    route.fulfill({
      headers,
      json: {
        elements: [
          {
            type: 'way',
            id: 123,
            nodes: [1, 2],
            tags: {
              highway: 'secondary',
              surface: 'asphalt',
              'width:carriageway': '1.9 m',
              'shoulder:width': '0.5 m',
            },
            geometry: [
              { lat: 44, lon: 5.993 },
              { lat: 44, lon: 6.007 },
            ],
          },
        ],
      },
    }),
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.tap('.new')
  const search = page.getByRole('search').locator('input')
  await search.fill('Narrow pass')
  await search.press('Enter')
  await page.locator('[data-size]').filter({ hasText: '1.6 × 2.2 km' }).waitFor()
  await page.tap('[data-build]')
  await page.waitForSelector('.rrb-error:visible')
  assert.match(await page.innerText('.rrb-error'), /1.2 m/)
  assert.equal(await page.isVisible('[data-save]'), false)
  await page.tap('[data-widen]')
  await page.waitForSelector('[data-preview]:visible, .rrb-error:visible')
  assert.equal(await page.isVisible('.rrb-error'), false, await page.textContent('.rrb-error'))
  assert.match(await page.innerText('[data-match]'), /Assisted width/)
  assert.match(await page.innerText('[data-quality]'), /assisted width/i)
  assert.match(await page.innerText('[data-profile]'), /0.50 m.*neutral/)
  for (const side of ['left', 'right']) assert.equal(await page.innerText('[data-' + side + ']'), '1.20 m')
  await page.tap('[data-detail] summary')
  assert.match(await page.innerText('[data-origin]'), /original 1.90 m/)
  await page.tap('[data-reverse]')
  assert.equal(await page.innerText('[data-left]'), '1.20 m')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
}
