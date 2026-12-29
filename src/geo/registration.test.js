import test from 'node:test'
import { PlaneGeometry } from 'three'
import assert from 'node:assert/strict'
import { controls, registered, usability, imageProfile } from './registration.js'
import { imageSources, imagery } from './sources.js'
import { coverage, textureCost, uvFrame, stitch } from '../terrain-color.js'
import { planAerial } from './aerial.js'
import index from './aerial-index.json' with { type: 'json' }

test('six summit checks report metre and pixel residuals, a shift rejects the optional image', () => {
  const rows = controls()
  assert.equal(rows.length, 6)
  assert.ok(rows.every((r) => r.metres < 2 && r.pixels < 4))
  assert.deepEqual(rows.map((r) => r.pixels.toFixed(2)), ['1.32', '1.79', '0.13', '3.45', '3.58', '1.25'])
  const shifted = index.bounds.map((x, i) => (i % 2 ? x : x + 0.00012))
  assert.ok(controls(shifted).every((r) => r.metres > 6))
  const ids = [22, 23, 32]
  const { width, height, bounds } = planAerial(ids)
  const detail = { ids, bounds, canvas: { width, height }, release: index.sha256 }
  assert.ok(registered(detail))
  for (const override of [
    { bounds: bounds.map((v) => v + 0.00005) },
    { release: 'changed' },
    { cloudy: true },
    { missing: true },
    { canvas: null },
    { canvas: { width: width - 1, height } },
    { ids: [999] },
  ])
    assert.equal(registered({ ...detail, ...override }), false)
  assert.equal(registered(null), false)
})

test('pixel centres, south axis, alpha, cloud-like returns, rights and imagery fallback are independent of elevation', async () => {
  const bounds = [7.38, 43.975, 7.396, 43.982]
  const geo = { lon: 7.38, lat: 43.982, sx: 80200, sz: 111132 }
  const uv = uvFrame(geo, bounds)
  assert.ok(Math.abs(uv.x) < 1e-8 && Math.abs(uv.y - 1) < 1e-8)
  const profile = imageProfile('IGN', bounds, { width: 2560, height: 1536 })
  assert.ok(Math.abs(0.5 * profile.pitchY * uv.w + 0.5 / 1536) < 1e-8)
  assert.ok(Math.abs(((0.5 * (bounds[2] - bounds[0])) / 2560) * geo.sx * uv.z - 0.5 / 2560) < 1e-9)
  assert.equal(usability(null), 'missing')
  assert.equal(usability([0, 0, 0, 0]), 'missing')
  assert.equal(usability([250, 248, 251, 255]), 'bright')
  assert.equal(usability([31, 50, 61, 255]), 'blank')
  assert.equal(usability([32, 50, 61, 255, 102, 140, 152, 255]), 'usable')
  assert.equal(imageSources(bounds, () => false).length, 0)
  assert.deepEqual(
    imageSources([-116, 37, -115.9, 37.1]).map((p) => p.layer),
    ['s2cloudless-2020'],
  )
  const urls = []
  const result = await imagery(bounds, null, async (url, b, source) => {
    urls.push(url)
    if (urls.length === 1) throw Error('Blank provider response')
    const params = new URL(url).searchParams
    return { source, canvas: { width: Number(params.get('WIDTH')), height: Number(params.get('HEIGHT')) } }
  })
  assert.match(urls[0], /ORTHOIMAGERY/)
  assert.match(urls[1], /s2cloudless-2020/)
  assert.equal(result.profile.native, 10)
  assert.equal(result.profile.capture, '2020')
  assert.equal(await imagery(bounds, null, async () => null), null)
  await assert.rejects(imagery(bounds, AbortSignal.abort()), /abort/i)
})

test('road, roof, water and crossing exclusions cover substitute geometry and texture estimates include mip levels', () => {
  const clear = { mask: { hit: () => null } }
  assert.equal(coverage(clear, 0, 0, 4, 3, 2), 0)
  assert.equal(coverage(clear, 0, 0, 30, 3, 2), 1)
  for (const kind of ['building', 'parking', 'water', 'pavement', 'structure']) {
    const land = { mask: { hit: (p, r, end, level) => level === null && { kind } } }
    assert.equal(coverage(land, 0, 0, 30, 3, 2), 0)
  }
  assert.equal(textureCost(4, 2), (8 + 2 + 1) * 4)
})

test('coarse edge controls the finer silhouette and lighting independently of image mode', () => {
  const top = new PlaneGeometry(96, 96, 10, 10)
  top.rotateX(-Math.PI / 2)
  const { position, normal, uv } = top.attributes
  const ground = (x, z) => ({ y: x * x * 0.01 + z * 0.5 })
  for (let k = 0; k < position.count; k++) {
    const x = position.getX(k),
      z = position.getZ(k)
    position.setY(k, ground(x, z).y)
  }
  stitch(top, 8, (_dx, dz) => (dz === -1 ? 2 : 8), ground)
  const k = 12
  assert.ok(Math.abs(position.getY(k + 2) - (position.getY(k) + position.getY(k + 4)) / 2) < 1e-5)
  for (let i = k; i <= k + 8; i++) {
    assert.ok(normal.getY(i) > 0.5)
    assert.equal(normal.getY(i), normal.getY(i - 11))
    assert.equal(uv.getY(i), uv.getY(i - 11))
    assert.ok(Math.abs(position.getY(i) - position.getY(i - 11) - 9) < 1e-5)
  }
})
