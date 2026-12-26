import assert from 'node:assert/strict'

export async function crossingChecks(page, shot = async () => {}) {
  await page.reload()
  await page.setViewportSize({ width: 390, height: 844 })
  const tap = (s) => page.tap(s)
  await tap('.new')
  await tap('[data-moulinet]')
  await tap('[data-build]')
  await page.waitForSelector('[data-preview]:visible')
  const length = Number(await page.getAttribute('[data-scrub]', 'max'))
  assert.ok(Math.abs(length - 1858.456) < 0.01, 'Moulinet length ' + length)
  const at = async (m, kind) => {
    await page.locator('[data-scrub]').evaluate((slider, m) => {
      slider.value = m
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    }, m)
    const detail = await page.innerText('[data-inspector] [data-turn]')
    assert.match(detail, kind)
    assert.match(detail, /clearance unknown/)
  }
  await tap('[data-driver]')
  await page.waitForSelector('[data-frame] canvas[data-station]')
  await at(176, /tunnel/)
  await page.locator('[data-frame]').scrollIntoViewIfNeeded()
  await shot('moulinet-tunnel')
  await at(1598, /Bridge over stream/)
  await shot('moulinet-bridge')
  await tap('[data-reverse]')
  await at(length - 1598, /Bridge over stream/)
  await page.fill('[aria-label="Course name"]', 'Moulinet return')
  await tap('[data-save]')
  await page.getByRole('heading', { name: 'Moulinet return' }).waitFor()
  await page.reload()
  await tap('.new')
  await tap('[data-saved]')
  await page.getByRole('button', { name: 'Inspect Moulinet return' }).tap()
  await page.waitForSelector('[data-preview]:visible')
  await at(length - 176, /tunnel/)
}
