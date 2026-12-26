import assert from 'node:assert/strict'

export async function infrastructureChecks(page, shot = async () => {}) {
  await page.reload()
  await page.setViewportSize({ width: 390, height: 844 })
  const tap = (s) => page.tap(s)
  await tap('.new')
  await tap('[data-argent]')
  await tap('[data-build]')
  await page.waitForSelector('[data-preview]:visible')
  const length = Number(await page.getAttribute('[data-scrub]', 'max'))
  assert.ok(Math.abs(length - 1380.23) < 0.02, 'Camp length ' + length)
  const at = async (m) => {
    await page.locator('[data-scrub]').evaluate((slider, m) => {
      slider.value = m
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    }, m)
    return page.textContent('[data-infrastructure]')
  }
  const pylon = await at(282)
  assert.match(pylon, /pylon · 40 m left/)
  assert.match(pylon, /generated safety rail/i)
  assert.match(await at(1325), /held for review/)
  await tap('[data-driver]')
  await page.waitForSelector('[data-frame] canvas[data-station]')
  await page.locator('[data-frame]').scrollIntoViewIfNeeded()
  await at(282)
  assert.match(await page.textContent('[data-close-up]'), /Pylon model/)
  await tap('[data-close-up]')
  await shot('camp')
  assert.equal(await page.getAttribute('[data-close-up]', 'aria-pressed'), 'true')
  await tap('[data-close-up]')
  await tap('[data-reverse]')
  assert.match(await at(length - 282), /pylon · 40 m right/)
  await page.fill('[aria-label="Course name"]', 'Return from Camp')
  await tap('[data-save]')
  await page.getByRole('heading', { name: 'Return from Camp' }).waitFor()
  await page.reload()
  await tap('.new')
  await tap('[data-saved]')
  await page.getByRole('button', { name: 'Inspect Return from Camp' }).tap()
  await page.waitForSelector('[data-preview]:visible')
  assert.match(await at(length - 282), /pylon · 40 m right/)
}
