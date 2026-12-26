import { sampleHeight } from './geo/terrain.js'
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
    let station, focus
    function draw(m, target) {
      if (signal.aborted) return
      station = m
      focus = target
      const p = road.at(m),
        q = road.at(m + 12)
      if (target) {
        // Elevated model inspection is distinct from driver visibility.
        const [x, z] = target.points[0]
        const y = sampleHeight(course.terrain, geo.lon + x / geo.sx, geo.lat - z / geo.sz) - geo.alt
        const bearing = Math.PI - target.yaw + 0.53
        camera.position.set(x + 8 * Math.sin(bearing), y + 7, z + 8 * Math.cos(bearing))
        camera.lookAt(x, y + (target.kind === 'pylon' ? 4 : 2.7), z)
      } else {
        camera.position.set(p.x, p.y + 1.45, p.z)
        camera.lookAt(q.x, q.y + 1.18, q.z)
        camera.rotateZ(Math.atan(p.bank))
      }
      show(m)
      renderer.render(scene, camera)
      renderer.domElement.dataset.station = String(m)
    }
    watch = new ResizeObserver(() => {
      if (signal.aborted || !host.clientWidth) return
      viewport.resize()
      if (station != null) draw(station, focus)
    })
    watch.observe(host)
    return draw
  } catch (error) {
    signal.removeEventListener('abort', close)
    if (!signal.aborted) close()
    throw error
  }
}
