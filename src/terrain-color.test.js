import assert from 'node:assert/strict'
import test from 'node:test'
import { MeshLambertMaterial } from 'three'
import { imageBudget, terrainColor, textureCost, textureSize } from './terrain-color.js'
import { planAerial } from './geo/aerial.js'
import index from './geo/aerial-index.json' with { type: 'json' }

test('mip budgets apply to combined optional textures, including on narrow images and missing memory hints', () => {
  const image = { width: 2400, height: 2600 }
  assert.equal(textureSize(image, imageBudget(false, 1)), undefined)
  const constrained = imageBudget(false, 2)
  const base = textureSize(image, constrained)
  assert.deepEqual(base, { width: 709, height: 768, cost: textureCost(709, 768) })
  assert.equal(constrained.detail, false)
  assert.equal(textureSize(image, { ...constrained, bytes: base.cost - 1 }), undefined)
  assert.equal(textureSize({ width: 1, height: 8000 }, constrained).width, 1)
  assert.equal(textureSize({ width: 0, height: 0 }, constrained), undefined)
  assert.equal(imageBudget(false, null).limit, 3072)
  assert.equal(imageBudget(true, 8).limit, 1536)
})

test('hold detail before the base texture and preserve the original image across disposal and a failed allocation', (t) => {
  const ids = [22, 23, 32]
  const { width, height, bounds } = planAerial(ids)
  const source = { width: 400, height: 300 }
  const c = {
    imagery: { canvas: source, bounds },
    aerial: { ids, bounds, canvas: { width, height }, release: index.sha256 },
  }
  const original = structuredClone(c)
  const base = textureCost(400, 300)
  const both = base + textureCost(width, height)
  for (const [bytes, expected] of [
    [both, both],
    [both - 1, base],
    [base, base],
    [base - 1, undefined],
  ]) {
    const material = new MeshLambertMaterial()
    terrainColor(material, c, {}, false, false, { ...imageBudget(false, 8), bytes })
    assert.equal(material.userData.aerialBytes, expected)
    material.dispose()
    assert.deepEqual(c, original)
  }
  const target = { getContext: () => null }
  const old = globalThis.document
  t.after(() => {
    if (old) globalThis.document = old
    else delete globalThis.document
  })
  globalThis.document = { createElement: () => target }
  const material = new MeshLambertMaterial()
  terrainColor(material, c, {}, false, false, { limit: 200, bytes: base, detail: false })
  assert.equal(target.width, 1)
  assert.equal(material.userData.aerialBytes, undefined)
  assert.deepEqual(c, original)
  material.dispose()
})
