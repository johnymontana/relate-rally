import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

// Synthetic recording from public road geometry. Never use a personal file.
export async function trackChecks(page, capture = async () => {}) {
  const { ways } = JSON.parse(gunzipSync(await readFile('public/geo/roads.json.gz')))
  const points = ways.find((w) => w.wayId === 1040749069).line
  const name = 'PrivateFixture43029'
  const file = {
    name: name + '.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(
      '<gpx version="1.1" creator="' +
        name +
        '" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>' +
        name +
        '</name>' +
        '<trkseg><trkpt lon="7.00123456789" lat="45.01"/><trkpt lon="7.1" lat="45.01"/></trkseg>' +
        '<trkseg>' +
        points
          .map(
            ([lon, lat]) =>
              '<trkpt lon="' + lon + '" lat="' + lat + '"><time>2011-09-08T23:45:12Z</time></trkpt>',
          )
          .join('') +
        '</trkseg></trk></gpx>',
    ),
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.tap('.new')
  await page.waitForSelector('[data-import-drive]')
  const requests = [],
    logs = []
  const observe = (r) => {
    if (!r.url().startsWith('blob:') && !r.url().startsWith('data:'))
      requests.push({ url: r.url(), method: r.method() })
  }
  const log = (m) => logs.push(m.text())
  page.on('request', observe)
  page.on('console', log)
  const open = () => page.setInputFiles('[data-drive-file]', file)
  await open()
  await page.waitForSelector('[data-track-part] option', { state: 'attached' })
  // Preview an outside-pack section. The disclosure must precede lookup
  // and even automatic street tiles must stay off during private review.
  await page.tap('[data-trim]')
  await page.waitForSelector('[data-match-drive]:visible')
  assert.match(await page.innerText('[data-match-drive]'), /Request OSM roads/)
  assert.match(await page.innerText('[data-track-note]'), /west, south, east, north/)
  await page.tap('[data-cancel-drive]')
  assert.equal(await page.innerText('[data-pins]'), 'Set route pins')
  await open()
  await page.waitForSelector('[data-track-part] option', { state: 'attached' })
  assert.equal(await page.locator('[data-track-part] option').count(), 2)
  await page.selectOption('[data-track-part]', '1')
  await page.fill('[data-trim-start]', '670')
  await page.fill('[data-trim-end]', '1550')
  await page.tap('[data-trim]')
  await page.waitForSelector('[data-match-drive]:visible')
  assert.equal(await page.innerText('[data-match-drive]'), 'Match offline')
  await page.tap('[data-match-drive]')
  await page.waitForSelector('[data-accept-drive]:visible')
  assert.match(await page.innerText('[data-track-note]'), /880 m matched/)
  await capture('match')
  await page.tap('[data-accept-drive]')
  await page.locator('[data-stop-list]').getByText('Adjust').first().tap()
  await page.locator('[data-fraction]').press('ArrowRight')
  await page.tap('[data-add-pin]')
  await page.tap('[data-use-pins]')
  await page.tap('[data-build]')
  await page.waitForSelector('[data-preview]:visible,.rrb-error:visible')
  assert.equal(await page.isVisible('.rrb-error'), false, await page.textContent('.rrb-error'))
  assert.match(await page.innerText('[data-match]'), /Private drive/)
  await page.tap('[data-reverse]')
  await page.fill('[aria-label="Course name"]', 'Local recording')
  await page.tap('[data-save]')
  await page.getByRole('heading', { name: 'Local recording' }).waitFor()
  page.off('request', observe)
  page.off('console', log)
  const origin = new URL(page.url()).origin
  assert.deepEqual(
    requests
      .filter((r) => new URL(r.url).origin !== origin || r.method !== 'GET')
      .map((r) => new URL(r.url).origin),
    [],
  )
  assert.ok(!logs.some((line) => line.includes(name) || line.includes('7.00123456789')))
  const valid = await page.evaluate(async (name) => {
    const read = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await read(indexedDB.open('relate-rally'))
    try {
      const all = await read(db.transaction('courses').objectStore('courses').getAll())
      const stored = all.find((c) => c.name === 'Local recording')
      const json = JSON.stringify(stored)
      return (
        stored?.recipe?.recording?.samples > 1 &&
        stored.facts.reversed &&
        ![name, '7.00123456789', '2011-09-08T23:45:12Z', 'trkpt'].some((s) => json.includes(s))
      )
    } finally {
      db.close()
    }
  }, name)
  assert.equal(valid, true)
  await page.reload()
  await page.tap('.new')
  await page.tap('[data-saved]')
  await page.getByRole('button', { name: 'Local recording', exact: false }).first().tap()
  await page.getByRole('heading', { name: 'Local recording' }).waitFor()
  await page.tap('#start')
  await page.waitForFunction(() => document.querySelector('.signal')?.textContent === 'GO')
  await page.tap('#pause')
  await page.tap('#exit')
}
