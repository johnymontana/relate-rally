import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Box3, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

for (const variant of ['07', 'alpine', 'tarmac']) {
  test(`Relate ${variant} loads in Three.js with working axle and light bindings`, async () => {
    const path = new URL(`../public/cars/relate-${variant}.glb`, import.meta.url)
    const binary = await readFile(path)
    const bytes = binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength)
    const { scene } = await new GLTFLoader().parseAsync(bytes, '')
    const body = scene.getObjectByName('Body')
    assert.ok(body)
    let lights
    body.traverse(object => {
      if (object.material?.name === 'Brake') lights = object.material
    })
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
