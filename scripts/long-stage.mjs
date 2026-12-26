// A fixed test search result chooses a polygon without any live geocoding.
// The builder still clips the pack and plans the complete route normally.
export const longRing = [
  [7.368, 43.976],
  [7.368, 43.985],
  [7.392, 43.985],
  [7.392, 43.976],
]
export const longWants = { distance: 3500, elevation: 'uphill', surface: 'asphalt' }

export async function selectLong(page, summit) {
  await page.evaluate(([[w, s], , [e, n]]) => {
    const fetch = window.fetch
    window.fetch = (url, ...args) => {
      if (!String(url).startsWith('https://nominatim.openstreetmap.org/search?')) return fetch(url, ...args)
      window.fetch = fetch
      return Promise.resolve(
        Response.json([
          {
            name: 'Long benchmark',
            display_name: 'Long benchmark, Turini',
            lon: (w + e) / 2,
            lat: (s + n) / 2,
            boundingbox: [s, n, w, e],
          },
        ]),
      )
    }
  }, longRing)
  const search = page.getByRole('search').locator('input')
  await search.fill('Long benchmark')
  await search.press('Enter')
  await page.locator('[data-size]').filter({ hasText: '1.9 × 1.0 km' }).waitFor()
  for (const [key, val] of Object.entries(longWants))
    await page.selectOption('[data-' + key + ']', String(val))
  if (((await page.getAttribute('[data-pilot]', 'aria-pressed')) === 'true') !== summit)
    await page.click('[data-pilot]')
}
