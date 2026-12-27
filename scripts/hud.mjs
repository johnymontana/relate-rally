import assert from 'node:assert/strict'

// Validate rendered visibility, not just the existence of an INTO node.
// Run at the Pikes start where both calls remain stable before launch.
export async function linkedDisplay(page) {
  const original = page.viewportSize()
  try {
    for (const [width, height] of [[568, 320], [844, 390], [320, 568], [390, 844], [667, 375]]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction((w) => document.querySelector('.drive-hud').clientWidth === w, width)
      const problems = await page.evaluate(() => {
        const elements = ['#turn', '#after', '#meters', '#surface', '.race-tools', '.dial', '.touch-help']
        const boxes = elements.map((s) => document.querySelector(s).getBoundingClientRect())
        const errors = []
        for (const [i, a] of boxes.entries()) {
          const css = getComputedStyle(document.querySelector(elements[i]))
          if (css.visibility !== 'visible' || !a.width || !a.height || a.top < 0 ||
            a.left < 0 || a.right > innerWidth || a.bottom > innerHeight) errors.push(elements[i])
          for (const [j, b] of boxes.entries()) {
            if (j > i && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)
              errors.push(elements[i] + ' overlaps ' + elements[j])
          }
        }
        return errors
      })
      assert.deepEqual(problems, [], 'Pikes HUD ' + width + ' · ' + problems.join(', '))
      assert.match(await page.textContent('#after'), /INTO6/)
      if (width === 568) {
        for (const label of ['Far chase', 'Hood', 'Chase']) {
          await page.tap('#cam')
          await page.waitForFunction((name) => document.querySelector('.tool-tip').textContent === name, label)
          const tip = await page.locator('.tool-tip').boundingBox()
          const dial = await page.locator('.dial').boundingBox()
          assert.ok(tip.y + tip.height < dial.y)
          assert.ok(await page.isVisible('#after'))
        }
      }
    }
  } finally {
    await page.setViewportSize(original)
  }
}

// Check the opening Malmö pair at speed instead of manufacturing a note.
export async function malmoDisplay(page) {
  const original = page.viewportSize()
  await page.setViewportSize({ width: 568, height: 320 })
  await page.keyboard.down('w')
  try {
    await page.waitForFunction(() => {
      const after = document.querySelector('#after')
      return after?.textContent === 'INTO2' && !after.hidden &&
        getComputedStyle(after).visibility === 'visible' && after.getBoundingClientRect().width > 0
    })
  } finally {
    await page.keyboard.up('w')
    await page.setViewportSize(original)
  }
}
