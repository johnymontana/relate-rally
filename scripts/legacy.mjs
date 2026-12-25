import assert from 'node:assert/strict'

// The browser context belongs to this test. Start with an actual generated
// course, then emulate the legacy single-material payload and saved record.
export async function legacyCourse(page) {
  await page.evaluate(async () => {
    const request = (value) =>
      new Promise((resolve, reject) => {
        value.onsuccess = () => resolve(value.result)
        value.onerror = () => reject(value.error)
      })
    const db = await request(indexedDB.open('relate-rally'))
    try {
      const tx = db.transaction(['courses', 'catalog', 'records', 'assets'], 'readwrite')
      const store = tx.objectStore('courses')
      const original = (await request(store.getAll())).find((c) => c.name === 'M70 pilot')
      const assets = original.manifest.assets
      const read = (name) => request(tx.objectStore('assets').get(assets[name]))
      original.terrain.data = await read('grid')
      original.terrain.tiles.table = await read('index')
      original.terrain.tiles.data = await read('tiles')
      original.imagery.image = await read('image')
      const id = 'legacy-turini',
        name = 'Legacy Turini'
      // Restore the unmodified forward route. Old files have no local frame flag.
      const route = original.facts.reversed ? original.route.toReversed() : original.route
      const course = {
        id,
        name,
        route,
        surface: 'asphalt',
        terrain: original.terrain,
        imagery: original.imagery,
        length: original.length,
        roadSource: 'OpenStreetMap',
        location: 'Turini',
        fictional: false,
      }
      store.add(course)
      tx.objectStore('catalog').add({
        id,
        name,
        surface: course.surface,
        length: course.length,
        updatedAt: Date.now() + 1,
      })
      tx.objectStore('records').add({ id, seconds: 125.25, splits: [41, 84], date: 1700000000000 })
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  })
  await page.reload()
  await page.waitForFunction(() => document.querySelector('.counter b')?.textContent === '07')
  await page.tap('.new')
  await page.tap('[data-saved]')
  await page.getByRole('button', { name: 'Inspect Legacy Turini' }).tap()
  await page.waitForSelector('[data-scrub]')
  assert.match(await page.innerText('[data-quality]'), /Width unknown/)
  await page.tap('[data-reverse]')
  await page.tap('[data-detail] summary')
  assert.match(await page.innerText('[data-origin]'), /original source unavailable/)
  await page.tap('[data-saved]')
  await page.locator('[data-library] button').filter({ hasText: 'Legacy Turini' }).first().tap()
  await page.getByRole('heading', { name: 'Legacy Turini' }).waitFor()
  await page.tap('#detail')
  await page.waitForSelector('#infoRace')
  assert.match(await page.locator('#modal').innerText(), /02:05[.]250/)
  await page.tap('#dismiss')
  await page.tap('#start')
  await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
  assert.match(await page.innerText('#remaining'), /left/)
  await page.tap('#pause')
  await page.tap('#exit')
}
