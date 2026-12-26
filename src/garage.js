import * as T from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { screen, vehicle, disposeTree } from './graphics.js'
import { cars } from './cars.js'
import { prefs, save, icon, notify } from './ui.js'
import './garage.css'

export function garage(view, back) {
  view.innerHTML = `<div class="showroom">
    <div class="bay"></div>
    <div class="specs"></div>
    <div class="orbit">${icon('Rotate3d', 18)} Drag to rotate · Pinch or scroll to zoom</div>
    <div class="swatches"></div>
    <button id="choose" class="primary">Quick race ${icon('ChevronsRight', 24)}</button>
  </div>`
  const root = view.firstElementChild,
    bay = root.querySelector('.bay'),
    specsEl = root.querySelector('.specs'),
    swatches = root.querySelector('.swatches'),
    race = root.querySelector('#choose')
  const { scene, camera, renderer, close } = screen(bay)
  const lights = new RoomEnvironment()
  const pmrem = new T.PMREMGenerator(renderer)
  const reflections = pmrem.fromScene(lights, 0.04)
  lights.dispose()
  pmrem.dispose()
  scene.environment = reflections.texture
  scene.environmentIntensity = 0.61
  scene.environmentRotation.y = 0.52
  const light = new T.DirectionalLight(0xfff7ed, 2.1)
  light.position.set(4, 6, -5)
  light.castShadow = true
  light.shadow.mapSize.set(1024, 1024)
  light.shadow.normalBias = 0.01
  const edge = new T.DirectionalLight(0xbbdbff, 3.2)
  edge.position.set(-3, 4, 6)
  scene.add(new T.HemisphereLight(0xd5deef, 0x585765, 0.76), light, edge)
  const floor = new T.Mesh(new T.PlaneGeometry(60, 60), new T.ShadowMaterial({ opacity: 0.52 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)
  const ctl = new OrbitControls(camera, renderer.domElement)
  ctl.target.set(0, 0.75, 0)
  camera.position.set(5.7, 2.48, -4.89)
  ctl.maxPolarAngle = 1.53
  ctl.minPolarAngle = 0.48
  ctl.enablePan = false
  ctl.minDistance = 4.2
  ctl.maxDistance = 8.6
  ctl.enableDamping = true
  ctl.dampingFactor = 0.15
  // Draw only while the camera is moving or the selected car changes.
  // OrbitControls requests the next frame as long as it is still damping.
  let frame
  const draw = () => {
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      ctl.update()
      renderer.render(scene, camera)
    })
  }
  ctl.addEventListener('change', draw)
  window.addEventListener('resize', draw)
  renderer.domElement.addEventListener('webglcontextrestored', draw)
  renderer.domElement.setAttribute('role', 'img')
  const resize = () => {
    camera.aspect = bay.clientWidth / Math.max(bay.clientHeight, 1)
    camera.fov = (2 * Math.atan(Math.max(0.27, 0.375 / camera.aspect)) * 180) / Math.PI
    camera.updateProjectionMatrix()
    renderer.setSize(bay.clientWidth, bay.clientHeight, false)
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(bay)
  let item,
    version = 0
  swatches.innerHTML = cars
    .map(
      ({ model, number, accent }) =>
        `<button style="--paint:#${accent.toString(16).padStart(6, '0')}" title="${model}"><b>#${number}</b>${model}</button>`,
    )
    .join('')
  const options = swatches.querySelectorAll('button')
  const showSpecs = (i) => {
    const { model, number, mass, setup, name, tyres } = cars[i]
    specsEl.innerHTML = `<div class="location"><i class="speedmarks"></i> Rally 1 &nbsp;/&nbsp; #${number}</div>
      <h1>${model}</h1>
      <p>${setup} setup <span>${name}</span></p>
      <div class="carstats">
        <span>Power<b>283 hp</b></span><span>Mass<b>${mass.toLocaleString('en-US')} kg</b></span>
        <span>Drive<b>AWD</b></span><span>Tyres<b>${tyres}</b></span>
      </div>`
    options.forEach((button, j) => button.setAttribute('aria-pressed', String(i === j)))
  }
  const choose = async (i) => {
    const stamp = ++version
    race.disabled = true
    showSpecs(i)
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
      const { model, number, name } = cars[i]
      renderer.domElement.setAttribute('aria-label', `${model} #${number} · ${name}`)
      draw()
      prefs.livery = i
      save()
    } catch (e) {
      if (stamp !== version) return
      if (item) showSpecs(prefs.livery)
      console.error(e)
      notify('Unable to load car model.')
    } finally {
      if (stamp === version) race.disabled = !item
    }
  }
  options.forEach((button, i) => (button.onclick = () => choose(i)))
  race.onclick = back
  choose(prefs.livery)
  return () => {
    version++
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', draw)
    renderer.domElement.removeEventListener('webglcontextrestored', draw)
    ctl.removeEventListener('change', draw)
    ctl.dispose()
    observer.disconnect()
    reflections.dispose()
    close()
  }
}
