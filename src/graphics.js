import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { prefs } from './ui.js'
import { cars } from './cars.js'

export const low = () =>
  prefs.quality === 'low' ||
  (prefs.quality === 'auto' && (matchMedia('(pointer:coarse)').matches || navigator.hardwareConcurrency <= 4))
export function screen(root, preview = false) {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(56, 1, 0.13, 2200)
  const renderer = new T.WebGLRenderer({
    antialias: !preview && !low(),
    powerPreference: 'high-performance',
    alpha: true,
  })
  const gl = renderer.getContext(),
    info = gl.getExtension('WEBGL_debug_renderer_info')
  const software =
    info && /swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  renderer.shadowMap.enabled = !preview && !low()
  renderer.shadowMap.type = T.PCFShadowMap
  const el = renderer.domElement
  el.style.cssText = 'display:block;position:absolute;inset:0;touch-action:none;width:100%;height:100%'
  root.prepend(el)
  function resize() {
    const w = root.clientWidth,
      h = root.clientHeight || 1
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setPixelRatio(Math.min(devicePixelRatio, preview || low() ? 1 : prefs.quality === 'high' ? 2 : 1.5))
    renderer.setSize(w, h, false)
  }
  resize()
  window.addEventListener('resize', resize)
  function close() {
    renderer.setAnimationLoop(null)
    window.removeEventListener('resize', resize)
    disposeTree(scene)
    scene.environment?.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    el.remove()
  }
  return { scene, camera, renderer, close, resize, software }
}
export function disposeTree(obj) {
  const items = new Set()
  obj.traverse((o) => {
    if (o.geometry) items.add(o.geometry)
    if (o.isInstancedMesh) items.add(o)
    if (o.shadow) items.add(o.shadow)
    for (const m of [o.material].flat()) {
      if (!m) continue
      items.add(m)
      for (const x of Object.values(m)) if (x?.isTexture) items.add(x)
    }
  })
  for (const item of items) {
    if (item.isTexture) item.image?.close?.()
    item.dispose?.()
  }
}
export async function texture(name) {
  const t = await new T.TextureLoader().loadAsync('/textures/' + name)
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = low() ? 2 : 8
  t.wrapS = t.wrapT = T.RepeatWrapping
  return t
}
export function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d'), w, h)
  const t = new T.CanvasTexture(canvas)
  t.colorSpace = T.SRGBColorSpace
  return t
}
export async function landmark(name) {
  return (await new GLTFLoader().loadAsync('/malmo/' + name + '.glb')).scene
}
export async function vehicle(index) {
  const { file } = cars[index]
  const car = (await new GLTFLoader().loadAsync('/cars/relate-' + file + '.glb')).scene
  let brake
  car.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = !o.material.transparent
    o.receiveShadow = true
    if (o.material.name === 'Livery') {
      if (!o.material.map?.image) throw new Error('The car livery could not be decoded.')
      o.material.map.anisotropy = low() ? 2 : 8
    }
    if (o.material.name === 'Brake') brake = o.material
  })
  const wheels = ['FL', 'FR', 'RL', 'RR'].map((s) => car.getObjectByName('Wheel' + s))
  const shadow = new T.Mesh(
    new T.PlaneGeometry(3.55, 5.75),
    new T.MeshBasicMaterial({
      map: canvasTexture(128, 128, (c) => {
        c.filter = 'blur(8px)'
        c.fillStyle = '#000e'
        c.fillRect(24, 16, 80, 96)
      }),
      transparent: true,
      depthWrite: false,
    }),
  )
  shadow.position.y = 0.036
  shadow.rotation.x = -Math.PI / 2
  const root = new T.Group()
  root.add(car, shadow)
  return {
    root,
    car,
    animate(s, stop) {
      wheels.forEach((w, i) => {
        const axle = i < 2 ? s.front : s.rear
        w.rotation.set(-(axle?.rotation ?? s.spin), i < 2 ? -s.steer : 0, 0, 'YXZ')
      })
      if (brake) brake.emissiveIntensity = stop ? 3.5 : 0.28
      const body = car.getObjectByName('Body')
      if (body) {
        body.rotation.z = s.roll
        body.rotation.x = s.pitch
      }
    },
  }
}
