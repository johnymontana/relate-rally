import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box2, Box3, Texture, Vector2, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// Node has no browser image decoder. Check the embedded PNG bytes at the
// texture binding and leave decoding and rendering to the Chromium smoke tests.
function embeddedLivery(parser) {
  return {
    name: 'EmbeddedLivery',
    async loadTexture(index) {
      assert.equal(parser.json.images.length, 1)
      const image = parser.json.images[parser.json.textures[index].source]
      assert.equal(image.mimeType, 'image/png')
      assert.ok(Number.isInteger(image.bufferView), 'The livery must travel inside the GLB')
      const png = Buffer.from(await parser.getDependency('bufferView', image.bufferView))
      assert.equal(png.toString('hex', 0, 16), '89504e470d0a1a0a0000000d49484452', 'PNG signature and IHDR')
      assert.equal(png.readUInt32BE(16), 2048, 'Atlas width')
      assert.equal(png.readUInt32BE(20), 2048, 'Atlas height')
      return new Texture()
    },
  }
}

for (const variant of ['07', 'alpine', 'tarmac']) {
  test(`Relate ${variant} loads in Three.js with a packed livery, working axles and brake lights`, async () => {
    const path = new URL(`../public/cars/relate-${variant}.glb`, import.meta.url)
    const binary = await readFile(path)
    const bytes = binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength)
    assert.ok(bytes.byteLength <= 4 * 1024 * 1024, 'Vehicle must fit the 4 MiB download budget')
    const { scene } = await new GLTFLoader().register(embeddedLivery).parseAsync(bytes, '')
    assert.ok(scene.getObjectsByProperty('isMesh', true).length <= 26, 'Budget includes all four wheels')
    const envelope = new Box3().setFromObject(scene, true)
    assert.ok(envelope.min.x >= -1.08 && envelope.max.x <= 1.08, 'Check the road clearance envelope')
    const body = scene.getObjectByName('Body')
    assert.ok(body)
    const parts = body.getObjectsByProperty('isMesh', true)
    const livery = parts.find(part => part.material.name === 'Livery')
    assert.ok(livery?.material.map?.isTexture)
    const uv = livery.geometry.getAttribute('uv')
    assert.ok(uv.array.every(value => value >= 0 && value <= 1), 'UVs must be finite and inside the atlas')
    const boundsUV = new Box2()
    const point = new Vector2()
    for (let i = 0; i < uv.count; i++) boundsUV.expandByPoint(point.fromBufferAttribute(uv, i))
    const span = boundsUV.getSize(point)
    assert.ok(span.x > 0.5 && span.y > 0.5, 'The wrap must span both atlas axes')
    const glass = parts.find(part => part.material.name === 'Smoked polycarbonate')?.material
    assert.ok(glass?.transparent && glass.opacity > 0 && glass.opacity < 1, 'Windows must be tinted')
    const lights = parts.find(part => part.material.name === 'Brake')?.material
    assert.ok(lights?.emissive.r > 0, 'Brake material must have a red emissive channel')

    for (const axle of ['FL', 'FR', 'RL', 'RR']) {
      const wheel = scene.getObjectByName('Wheel' + axle)
      assert.ok(wheel)
      const center = new Vector3(axle[1] === 'L' ? -0.857 : 0.857, 0.338, axle[0] === 'F' ? -1.275 : 1.275)
      assert.ok(wheel.getWorldPosition(new Vector3()).distanceTo(center) < 0.001)
      const bounds = new Box3().setFromObject(wheel)
      assert.ok(Math.abs(bounds.min.y) < 0.003, `${axle} must contact the road`)
      wheel.rotation.set(-1, axle[0] === 'F' ? 0.2 : 0, 0, 'YXZ')
      assert.ok(wheel.getWorldPosition(new Vector3()).distanceTo(center) < 0.001)
    }
  })
}
