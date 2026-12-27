import assert from 'node:assert/strict'

function gestures(page, cdp, root) {
  const key = (id) => page.locator(root + ' [data-control=' + id + ']')
  async function point(id, finger, x = 0.5, y = 0.5) {
    const box = await key(id).boundingBox()
    assert.ok(box && box.width >= 43.9 && box.height >= 43.9, id + ' must fit a fingertip')
    return { x: box.x + x * box.width, y: box.y + y * box.height, id: finger }
  }
  async function touch(type, ...touchPoints) {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  }
  const value = async (id) => Number(await key(id).getAttribute('data-value'))
  return { key, point, touch, value }
}

export async function drivingDefaultsChecks(page) {
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('rally.settings')))
  await page.tap('#settings')
  assert.equal(await page.locator('#driving-defaults').count(), 0)
  await page.tap('[data-val=mi]')
  for (const name of ['earlyCalls', 'tyreFeedback']) {
    assert.equal(await page.getAttribute('[data-key=' + name + '][data-val=true]', 'aria-pressed'), 'true')
    await page.tap('[data-key=' + name + '][data-val=false]')
  }
  await page.tap('[data-tab=Controls]')
  assert.equal(await page.getAttribute('[data-key=precision][data-val=true]', 'aria-pressed'), 'true')
  await page.tap('[data-key=precision][data-val=false]')
  await page.tap('[data-tab=Handling]')
  assert.equal(await page.getAttribute('[data-key=handlingV2][data-val=true]', 'aria-pressed'), 'true')
  await page.tap('[data-key=handlingV2][data-val=false]')
  await page.tap('#dismiss')
  const classic = await saved()
  assert.equal(classic.units, 'mi')
  for (const key of ['precision', 'handlingV2', 'earlyCalls', 'tyreFeedback']) assert.equal(classic[key], false)
  await page.reload()
  await page.tap('#detail')
  assert.match(await page.innerText('[data-bests]'), /Personal best · Classic/)
  await page.tap('#dismiss')
  await page.tap('#settings')
  await page.tap('#driving-defaults')
  assert.deepEqual(await saved(), {
    ...classic, precision: true, handlingV2: true, earlyCalls: true, tyreFeedback: true,
  })
  assert.equal(await page.locator('#driving-defaults').count(), 0)
  await page.tap('[data-val=km]')
  await page.tap('#dismiss')
}

export async function settingsChecks(page) {
  for (const value of [false, true]) {
    const toggle = page.locator('[data-key=contextNotes][data-val=' + value + ']')
    await toggle.tap()
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  }
  await page.tap('[data-tab=Handling]')
  await page.tap('[data-val=simulation]')
  assert.equal(await page.getAttribute('[data-key=abs][data-val=false]', 'aria-pressed'), 'true')
  await page.tap('[data-tab=Controls]')
  const root = '.try-pads'
  const cdp = await page.context().newCDPSession(page)
  const { key, point, touch, value } = gestures(page, cdp, root)
  await page.tap('[data-val=wheel]')
  await key('wheel').waitFor()
  await page.tap('[data-val=arrows]')
  await key('left').waitFor()
  await page.tap('[data-val=rocker]')
  await key('rocker').waitFor()
  await page.tap('[data-val=pad]')
  await page.tap('[data-val=split]')
  assert.equal(await page.getAttribute('[data-key=precision][data-val=true]', 'aria-pressed'), 'true')
  const flick = page.locator('[data-key=flickShift][data-val=true]')
  assert.equal(await flick.getAttribute('aria-pressed'), 'false')
  await flick.tap()
  assert.equal(await flick.getAttribute('aria-pressed'), 'true')
  await page.locator(root).scrollIntoViewIfNeeded()
  const gas = await point('gas', 1, 0.5, 0.23)
  const pad = await point('pad', 2)
  const right = await point('pad', 2, 0.82)
  const brake = await point('brake', 3, 0.5, 0.65)
  // A single captured pedal releases in the gap and over the handbrake.
  await touch('touchStart', gas)
  await touch('touchMove', { ...gas, x: (gas.x + brake.x) / 2 })
  await page.waitForSelector(root + ' [data-control=gas]:not(.pressed)')
  assert.equal(await value('brake'), 0)
  await touch('touchMove', await point('hand', 1))
  await page.waitForFunction(() => document.querySelector('.try-pads output').textContent.includes('GAS 0%'))
  assert.equal(await value('hand'), 0)
  assert.equal(await value('gas'), 0)
  await touch('touchEnd')

  // Shift while holding gas with the other thumb. Keep the buttons too.
  await touch('touchStart', gas, pad)
  await touch('touchMove', gas, { ...right, y: right.y - 55 })
  await page.waitForFunction(() => document.querySelector('.try-pads output').textContent.includes('D2'))
  assert.ok((await value('pad')) > 0.4)
  assert.ok((await value('gas')) > 0.7)
  await touch('touchEnd')
  await touch('touchStart', gas, pad)
  await touch('touchMove', gas, right)
  await page.waitForSelector(root + ' [data-control=pad].pressed')
  assert.ok((await value('pad')) > 0.4)
  await touch('touchStart', gas, right, brake)
  assert.ok((await value('gas')) > 0.7 && (await value('gas')) < 0.9)
  assert.ok((await value('brake')) > 0.25 && (await value('brake')) < 0.45)
  await touch('touchMove', { ...brake, id: 1 }, pad, brake)
  await page.waitForSelector(root + ' [data-control=gas]:not(.pressed)')
  assert.ok((await value('brake')) > 0)
  await touch('touchCancel')
  await page.waitForSelector(root + ' .held', { state: 'detached' })
  await page.waitForSelector(root + ' [data-control=brake]:not(.pressed)')
  assert.equal(await value('brake'), 0)
  await cdp.detach()
  await page.tap('[data-tab=Layout]')
  await page.tap('[data-key=leftHanded][data-val=true]')
  assert.ok((await point('pad', 2)).x > (await point('gas', 1)).x)
  await page.tap('#restore')
  assert.ok((await point('pad', 2)).x < (await point('gas', 1)).x)
}

export async function drivingChecks(page) {
  const root = '.drive-hud'
  const cdp = await page.context().newCDPSession(page)
  const { key, point, touch } = gestures(page, cdp, root)
  assert.match(await page.locator('#surface').textContent(), /asphalt|gravel/)
  await key('shiftUp').waitFor() // Saved Simulation profile survived the course-builder reload.
  const gas = await point('gas', 1, 0.5, 0.1)
  await touch('touchStart', gas)
  await page.waitForFunction(() => Number(document.getElementById('kmh')?.textContent) > 5)
  await touch('touchEnd')
  await key('shiftUp').tap()
  await page.waitForFunction(() => document.querySelector('#gear')?.textContent === '2')
  await page.keyboard.down('s')
  await page.waitForFunction(() => document.querySelector('#kmh')?.textContent === '0')
  // This stage starts uphill. Keep the brake held across both shifts because
  // unaided manual releases hill hold after 0.4 s without pedal input.
  await key('reverse').tap()
  await page.waitForFunction(() => document.querySelector('#gear')?.textContent === 'R')
  await page.keyboard.press('v')
  await page.waitForFunction(() => document.querySelector('#gear')?.textContent === '1')
  await page.keyboard.up('s')
  await touch('touchStart', await point('brake', 1), await point('pad', 2))
  await page.waitForSelector(root + ' [data-control=brake].held')
  await page.setViewportSize({ width: 667, height: 375 })
  await page.waitForSelector('#resume')
  await touch('touchCancel')
  assert.equal(await page.locator(root + ' .held').count(), 0)
  const paused = await page.textContent('#time')
  await page.tap('#setup-race')
  assert.equal(await page.getAttribute('[data-key=precision][data-val=true]', 'aria-pressed'), 'true')
  await page.tap('[data-tab=Handling]')
  assert.ok(await page.isDisabled('[data-key=handlingV2][data-val=true]'))
  assert.equal(await page.textContent('#time'), paused)
  await page.tap('[data-tab=Controls]')
  await page.tap('[data-val=arrows]')
  await page.tap('#dismiss')
  await page.tap('#resume')
  const left = await point('left', 1)
  await touch('touchStart', left)
  await page.waitForFunction(() => parseFloat(document.querySelector('#balance').style.left) < 40)
  await touch('touchCancel')
  await page.waitForSelector('#resume')
  assert.equal(await page.locator(root + ' .held').count(), 0)
  await page.tap('#resume')
  await page.waitForFunction(() => parseFloat(document.querySelector('#balance').style.left) === 50)
  await cdp.detach()
}
