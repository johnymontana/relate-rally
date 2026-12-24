import * as T from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { screen, vehicle, disposeTree } from './graphics.js'
import { prefs, save, liveries, icon, notify } from './ui.js'
import './garage.css'

const specs = [
  ['R1 Works', '07', '1,250', 'All-round'],
  ['R1 Alpine', '21', '1,280', 'Gravel'],
  ['R1 Tarmac', '33', '1,230', 'Asphalt'],
]
export function garage(view, back) {
  view.innerHTML = `<div class="showroom">
    <div class="bay"></div>
    <div class="specs"></div>
    <div class="orbit">${icon('Rotate3d', 18)} Drag to rotate</div>
    <div class="swatches"></div>
    <button id="choose" class="primary">Quick race ${icon('ChevronsRight', 24)}</button>
  </div>`
  const root = view.firstElementChild,
    bay = root.querySelector('.bay'),
    specsEl = root.querySelector('.specs'),
    swatches = root.querySelector('.swatches')
  const { scene, camera, renderer, close } = screen(bay)
  const lights = new RoomEnvironment()
  const pmrem = new T.PMREMGenerator(renderer)
  const reflections = pmrem.fromScene(lights, 0.04)
  lights.dispose()
  pmrem.dispose()
  scene.environment = reflections.texture
  scene.environmentIntensity = 0.8
  const light = new T.DirectionalLight(0xfff7ed, 2.4)
  light.position.set(5, 7, -4)
  light.castShadow = true
  light.shadow.mapSize.set(1024, 1024)
  light.shadow.normalBias = 0.01
  const edge = new T.DirectionalLight(0xa8cbff, 3.6)
  edge.position.set(-6, 2, 2)
  scene.add(new T.HemisphereLight(0xd5deef, 0x585765, 1.1), light, edge)
  const floor = new T.Mesh(new T.PlaneGeometry(60, 60), new T.ShadowMaterial({ opacity: 0.52 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)
  const ctl = new OrbitControls(camera, renderer.domElement)
  ctl.target.set(0, 0.75, 0)
  camera.position.set(4.95, 2.25, -5.65)
  ctl.maxPolarAngle = 1.53
  ctl.minPolarAngle = 0.48
  ctl.enablePan = false
  ctl.enableZoom = false
  ctl.enableDamping = true
  const resize = () => {
    camera.aspect = bay.clientWidth / Math.max(bay.clientHeight, 1)
    camera.fov = (2 * Math.atan(Math.max(0.27, 0.375 / camera.aspect)) * 180) / Math.PI
    camera.updateProjectionMatrix()
    renderer.setSize(bay.clientWidth, bay.clientHeight, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(bay)
  let item,
    version = 0
  const choose = async (i) => {
    const stamp = ++version,
      [name, no, mass, setup] = specs[i]
    specsEl.innerHTML = `<div class="location"><i class="speedmarks"></i> Rally 1 &nbsp;/&nbsp; #${no}</div>
      <h1>${name}</h1>
      <p>${setup} setup &nbsp; · &nbsp; ${liveries[i].name}</p>
      <div class="carstats"><span>Power<b>283 hp</b></span><span>Mass<b>${mass} kg</b></span><span>Drive<b>AWD</b></span></div>`
    swatches.innerHTML = specs
      .map(
        ([s, n], j) =>
          `<button aria-pressed="${i === j}" style="--paint:#${liveries[j].accent.toString(16).padStart(6, '0')}" title="${s}"><b>#${n}</b>${s}</button>`,
      )
      .join('')
    swatches.querySelectorAll('button').forEach((b, j) => (b.onclick = () => choose(j)))
    try {
      const v = await vehicle(i)
      if (stamp !== version) {
        disposeTree(v.root)
        return
      }
      if (item) {
        scene.remove(item)
        disposeTree(item)
      }
      item = v.root
      scene.add(item)
      prefs.livery = i
      save()
    } catch (e) {
      console.error(e)
      notify('Unable to load car model.')
    }
  }
  root.querySelector('#choose').onclick = back
  choose(prefs.livery)
  renderer.setAnimationLoop(() => {
    ctl.update()
    renderer.render(scene, camera)
  })
  return () => {
    version++
    ctl.dispose()
    observer.disconnect()
    reflections.dispose()
    close()
  }
}
