import { screen } from './graphics.js'
import { world } from './world.js'

// Create the reduced race scene only on request. No car simulation, timing,
// database handle, or network access to map providers is needed.
export async function driverPreview(host, profile, course, signal) {
  signal.throwIfAborted()
  const viewport = screen(host, true)
  const { renderer, camera, scene } = viewport
  const { road, geo } = profile
  let watch
  const close = () => {
    watch?.disconnect()
    viewport.close()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    camera.far = 380
    camera.fov = 70
    camera.updateProjectionMatrix()
    const show = await world(scene, road, geo, course, signal)
    signal.throwIfAborted()
    let station
    function draw(m) {
      if (signal.aborted) return
      station = m
      const p = road.at(m),
        q = road.at(m + 12)
      camera.position.set(p.x, p.y + 1.45, p.z)
      camera.lookAt(q.x, q.y + 1.18, q.z)
      camera.rotateZ(Math.atan(p.bank))
      show(m)
      renderer.render(scene, camera)
      renderer.domElement.dataset.station = String(m)
    }
    watch = new ResizeObserver(() => {
      if (signal.aborted || !host.clientWidth) return
      viewport.resize()
      if (station != null) draw(station)
    })
    watch.observe(host)
    return draw
  } catch (error) {
    signal.removeEventListener('abort', close)
    if (!signal.aborted) close()
    throw error
  }
}
