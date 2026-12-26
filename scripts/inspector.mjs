import assert from 'node:assert/strict'

const station = async (page) => Number(await page.getAttribute('[data-inspector]', 'data-metre'))

async function sync(page, camera = false) {
  const m = await station(page)
  assert.ok(Math.abs(Number(await page.inputValue('[data-scrub]')) - m) < 0.01)
  assert.equal(Number(await page.getAttribute('.leaflet-overlay-pane [data-station]', 'data-station')), m)
  if (camera) assert.equal(Number(await page.getAttribute('[data-frame] canvas', 'data-station')), m)
  return m
}

export async function basicInspector(page) {
  // No WebGL preview, no fine scenery and no optional network tiles.
  await page.evaluate(() => {
    const get = HTMLCanvasElement.prototype.getContext
    window.restoreCanvas = () => {
      HTMLCanvasElement.prototype.getContext = get
    }
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return type.startsWith('webgl') ? null : get.call(this, type, ...args)
    }
  })
  try {
    await page.tap('[data-driver]')
    await page.locator('[data-camera-state]').filter({ hasText: 'unavailable' }).waitFor()
  } finally {
    await page.evaluate(() => {
      window.restoreCanvas()
      delete window.restoreCanvas
    })
  }
  await page.tap('[data-driver]')
  await page.locator('[data-scrub]').press('ArrowRight')
  assert.ok((await sync(page)) > 0)
  await page.locator('[data-scrub]').press('End')
  assert.match(await page.innerText('[data-turn]'), /Finish/)
  await page.locator('[data-previous]').press('Enter')
  await page.locator('[data-ride]').press('Enter')
  await page.locator('[data-ride]').press('Enter')
  assert.equal(await page.getAttribute('[data-ride]', 'aria-label'), 'Play preview')
  assert.match(await page.innerText('[data-quality]'), /Width unknown/)
  await page.tap('[data-occupancy]')
  assert.match(await page.innerText('[data-clearances]'), /pavement/)
  assert.ok(await page.locator('.leaflet-overlay-pane path[fill-opacity="0.12"]').count())
  await page.tap('[data-occupancy]')
  assert.equal(await page.locator('.leaflet-overlay-pane path[fill-opacity="0.12"]').count(), 0)
  await page.tap('[data-gap]')
  await page.tap('[data-next]')
  await sync(page)
}

export async function driverInspector(page) {
  await page.tap('[data-driver]')
  await page.waitForSelector('[data-frame] canvas[data-station]')
  const before = await sync(page, true)
  // A tap in the camera, a touch on the chart and a map pick all relocate
  // the same marker and camera. The route line ignores pointer events.
  await page.locator('[data-frame]').tap({ position: { x: 65, y: 45 } })
  const tapped = await sync(page, true)
  assert.ok(Math.abs(before - tapped) > 100)
  const cursor = await page.locator('.leaflet-overlay-pane [data-station]').boundingBox()
  const map = await page.locator('.rrb-leaflet').boundingBox()
  assert.ok(cursor.x >= map.x && cursor.x + cursor.width <= map.x + map.width)
  assert.ok(cursor.y >= map.y && cursor.y + cursor.height <= map.y + map.height)
  await page.locator('[data-scrub]').tap({ position: { x: 145, y: 15 } })
  const chart = await sync(page, true)
  assert.ok(Math.abs(tapped - chart) > 100)
  await page.tap('[data-center]')
  const point = await page.locator('.leaflet-overlay-pane path[stroke="#ff3438"]').evaluate((path) => {
    const p = path.getPointAtLength(path.getTotalLength() * 0.15).matrixTransform(path.getScreenCTM())
    return { x: p.x, y: p.y }
  })
  await page.touchscreen.tap(point.x, point.y)
  await page.waitForFunction(
    (chart) => Math.abs(Number(document.querySelector('[data-inspector]').dataset.metre) - chart) > 100,
    chart,
  )
  await sync(page, true)
  await page.tap('[data-reduced]')
  await page.tap('[data-ride]')
  const at = await station(page)
  await page.waitForFunction(
    (at) => Number(document.querySelector('[data-inspector]').dataset.metre) > at,
    at,
  )
  await page.tap('[data-ride]')
  assert.equal(await page.getAttribute('[data-ride]', 'aria-label'), 'Play preview')
  await page.tap('[data-driver]')
  assert.equal(await page.locator('[data-frame] canvas').count(), 0)
  await page.tap('[data-landmark]')
  const m = await sync(page)
  const grade = parseFloat(await page.innerText('[data-grade]'))
  const length = Number(await page.getAttribute('[data-scrub]', 'max'))
  const evidence = await page.textContent('[data-provenance]')
  await page.tap('[data-reverse]')
  const reversed = await sync(page)
  assert.ok(Math.abs(reversed - (length - m)) < 0.01)
  assert.equal(parseFloat(await page.innerText('[data-grade]')), -grade)
  assert.equal(await page.textContent('[data-provenance]'), evidence)
  await page.tap('[data-detail] summary')
  assert.match(
    await page.innerText('[data-origin]'),
    /Way \d+ · Visit \d+ · [\d.]+% along source · .*OpenStreetMap/,
  )
  assert.match(await page.innerText('[data-credits]'), /IGN/)
  assert.match(await page.innerText('[data-land]'), /Overture/)
  return { reversed, evidence, origin: await page.innerText('[data-origin]') }
}

export async function inspectSaved(page, saved, rendering) {
  await page.tap('.new')
  await page.tap('[data-saved]')
  await page.getByRole('button', { name: 'Inspect M70 pilot' }).tap()
  await page.waitForSelector('[data-scrub]')
  assert.equal(await sync(page), saved.reversed)
  if (rendering) assert.match(await page.textContent('[data-providers]'), rendering)
  assert.equal(await page.textContent('[data-provenance]'), saved.evidence)
  await page.tap('[data-detail] summary')
  assert.equal(await page.innerText('[data-origin]'), saved.origin)
  // Leaving while a new preview is loading must remove its renderer and marker.
  await page.tap('[data-driver]')
  await page.tap('[data-back]')
  assert.equal(await page.locator('[data-frame] canvas, .leaflet-overlay-pane [data-station]').count(), 0)
}
