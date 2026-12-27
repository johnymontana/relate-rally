import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bends } from '../src/graph/practice.js'
import { rulesetKey } from '../src/graph/revision.js'
import { preferences } from '../src/controls.js'
import { drape, presets } from '../src/geo/index.js'
import { decodeTurini } from '../src/geo/terrain.js'

// Synthetic history in a disposable Playwright context only.
export async function practiceChecks(page, shot = async () => {}) {
  const terrain = await decodeTurini(
    new Blob([readFileSync(new URL('../public/geo/turini.dem', import.meta.url))]),
  )
  const stage = presets.find((p) => p.id === 'turini')
  const corners = bends({ ...stage, route: drape(stage.route, terrain) }).map(
    ({ call, meters, span, direction, grade, surface }) => ({
      key: call,
      call,
      near: true,
      span,
      direction,
      grade,
      meters,
      surface,
      locks: 4,
      off: 0,
      impacts: 0,
    }),
  )
  const settings = preferences({ quality: 'low', telemetry: true })
  const entry = { controls: { ...settings, device: 'keyboard' }, seconds: 160, corners }
  await page.evaluate(
    ({ settings, entry, key }) =>
      new Promise((resolve, reject) => {
        localStorage.setItem('rally.settings', JSON.stringify(settings))
        const request = indexedDB.open('relate-rally-coaching', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('history')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const tx = request.result.transaction('history', 'readwrite')
          tx.objectStore('history').put([entry, { ...entry, seconds: 168 }], key)
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      }),
    { settings, entry, key: rulesetKey(stage.id, settings) },
  )
  await page.reload()
  await page.setViewportSize({ width: 390, height: 844 })
  const tap = (s) => page.tap(s)
  await tap('.new')
  await tap('[data-approach]')
  await tap('[data-compare]')
  await tap('[data-build]')
  await page.waitForSelector('[data-practise]:visible')
  const match = page.locator('[data-coach-match]')
  assert.match(await match.textContent(), /this choice only/)
  const requests = []
  const watch = (r) => requests.push([r.method(), r.url().slice(0, 100)])
  page.on('request', watch)
  try {
    await tap('[data-practise]')
    await page.waitForFunction(
      () => !document.querySelector('[data-coach-match]').textContent.includes('Checking'),
    )
    assert.match(await match.textContent(), /2 finishes with brake lock/)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.locator('.rrb-practice').scrollIntoViewIfNeeded()
    await shot('practice')
    await tap('[data-practise]')
    assert.equal(await page.getAttribute('[data-route-index="0"]', 'aria-pressed'), 'true')
    assert.doesNotMatch(await match.textContent(), /brake lock/)
    assert.deepEqual(requests, [])
  } finally {
    page.off('request', watch)
  }
  const records = () =>
    page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open('relate-rally')
          req.onerror = () => reject(req.error)
          req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction(['catalog', 'records'])
            const catalog = tx.objectStore('catalog').getAllKeys()
            const scores = tx.objectStore('records').getAll()
            tx.oncomplete = () => {
              db.close()
              resolve([catalog.result, scores.result])
            }
            tx.onabort = () => reject(tx.error)
          }
        }),
    )
  const before = await records()
  await tap('[data-practise]')
  await page.waitForFunction(() =>
    document.querySelector('[data-coach-match]').textContent.includes('brake lock'),
  )
  await tap('#settings')
  await tap('#forget')
  await tap('#forget')
  await page.getByText(/Coaching history cleared/).waitFor()
  assert.doesNotMatch(await match.textContent(), /brake lock/)
  assert.deepEqual(await records(), before)
  await tap('#dismiss')
  await tap('[data-practise]')
  await page.waitForFunction(
    () => !document.querySelector('[data-coach-match]').textContent.includes('Checking'),
  )
  assert.match(await match.textContent(), /No close match/)
  await tap('#settings')
  await tap('[data-key=telemetry][data-val=false]')
  await tap('#dismiss')
  await page.waitForFunction(() => document.querySelector('[data-practise]').disabled)
  assert.doesNotMatch(await match.textContent(), /brake lock/)
}
