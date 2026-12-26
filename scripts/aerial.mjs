import assert from 'node:assert/strict'

export async function checkAerial(page, capture = async () => {}) {
  const panel = page.locator('[data-aerial]')
  await panel.locator('summary').click()
  const toggle = page.locator('[data-aerial-toggle]')
  const info = page.locator('[data-aerial-info]')
  const note = page.locator('[data-aerial-status]')
  assert.match(await info.textContent(), /19 tiles · 0 cached/)
  await page.selectOption('[data-aerial-limit]', '64')
  assert.ok(await toggle.isDisabled())
  assert.match(await note.textContent(), /Over the read limit/)
  await page.selectOption('[data-aerial-limit]', '256')
  await panel.evaluate((n) => n.scrollIntoView({ block: 'center' }))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await capture('plan')
  async function load() {
    await toggle.click()
    await page.waitForFunction(() => !document.querySelector('[data-aerial-limit]').disabled)
    assert.match(await info.textContent(), /19 tiles in use/, await note.textContent())
  }
  await load()
  await capture('ready')
  await toggle.click()
  // Vite preview sends no-cache, while the portable bundle permits reuse.
  const embedded = (await info.textContent()).includes('Embedded')
  assert.match(await info.textContent(), embedded ? /19 cached/ : /(19|0) cached/)
  await load()
  await panel.locator('summary').click()
}
