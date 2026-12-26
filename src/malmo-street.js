import * as T from 'three'
import { canvasTexture } from './graphics.js'
import { lateralPoint } from './drive.js'

// Move point features onto the same distance axis as tyres and pace calls.
function station(road, [x, z]) {
  const d = (p) => (p.x - x) ** 2 + (p.z - z) ** 2
  return road.samples.reduce((a, b) => (d(a) < d(b) ? a : b)).d
}

function board(scene, p, width, height, y, draw) {
  const map = canvasTexture(512, 128, draw)
  map.anisotropy = 4
  const mesh = new T.Mesh(new T.PlaneGeometry(width, height), new T.MeshLambertMaterial({ map }))
  mesh.position.set(p.x, y, p.z)
  mesh.rotation.y = -p.h
  scene.add(mesh)
}

function arrows(side) {
  return (c) => {
    c.fillStyle = '#1254a2'
    c.fillRect(0, 0, 512, 128)
    c.fillStyle = '#ffcf18'
    if (side > 0) {
      c.translate(512, 0)
      c.scale(-1, 1)
    }
    for (let x = 0; x < 512; x += 128) {
      c.beginPath()
      for (const [u, v] of [
        [4, 64],
        [61, 0],
        [118, 0],
        [61, 64],
        [118, 128],
        [61, 128],
      ])
        c.lineTo(x + u, v)
      c.fill()
    }
  }
}

export function street(scene, road, data, box, random, reduced) {
  const grey = 0x69767a,
    ivory = 0xf4f1e9,
    dark = 0x252b31
  function put(p, y, w, h, d, color) {
    box(p.x, y, p.z, w, h, d, -p.h, color)
  }
  bicycles(scene, data.racks, random, box, reduced)
  flags(scene, road, put)
  // Temporary planters in the pedestrian plazas, clear of the carriageway.
  for (const [from, to, side] of [
    [48, 120, 1],
    [139, 163, -1],
    [323, 389, 1],
    [465, 580, -1],
    [776, 830, 1],
    [1395, 1510, 1],
    [1704, 1798, -1],
  ]) {
    for (let m = from; m < to; m += 16) {
      const p = road.point(m, side * 7.45)
      put(p, 0.49, 1.45, 0.78, 1.45, 0x4b5052)
      put(p, 0.9, 1.5, 0.08, 1.5, 0x686d71)
      put(p, 0.95, 1.36, 0.06, 1.36, 0x47392d)
      const h = 4 + random() * 2
      for (const a of [0, Math.PI / 2]) box(p.x, h / 2 + 0.88, p.z, h * 0.85, h, 1, a - p.h, 0xccc88e, true)
    }
  }
  for (const [x, z] of data.trees) {
    const h = 6 + random() * 6,
      angle = random() * Math.PI,
      tint = new T.Color().setScalar(0.5 + 0.46 * random())
    for (let i = 0; i < 2; i++) box(x, h * 0.5, z, h * 0.82, h, 1, angle + (i * Math.PI) / 2, tint, true)
  }
  for (const [s, name] of data.streets) {
    const p = road.point(s + 24, 5.35)
    put(p, 1.52, 0.075, 3, 0.075, grey)
    put(p, 2.85, 2.77, 0.53, 0.085, dark)
    board(scene, road.point(s + 23.93, 5.35), 2.74, 0.51, 2.85, (c) => {
      c.fillStyle = '#f5f4ed'
      c.fillRect(0, 0, 512, 128)
      c.fillStyle = '#1b2535'
      c.font = 'bold 70px Arial'
      c.textAlign = 'center'
      c.fillText(name, 256, 88, 476)
    })
  }

  // Swedish pedestrian crossings, signals and cantilever street lights.
  let last = -20
  for (const m of data.crossings.map((p) => station(road, p)).sort((a, b) => a - b)) {
    if (m - last < 7 || m < 16) continue
    last = m
    for (let j = -3; j <= 3; j++) put(road.point(m, j * 0.95), 0.016, 0.48, 0.008, 2.55, 0xe9e6dc)
  }
  for (const point of data.signals) {
    const m = station(road, point)
    if (m < 6) continue
    for (const side of [-1, 1]) {
      const p = road.point(m - 5, side * 4.87)
      put(p, 1.9, 0.12, 3.8, 0.12, grey)
      put(p, 3.2, 0.46, 1.3, 0.28, 0x131b22)
      for (let i = 0; i < 3; i++) {
        const face = road.point(m - 5.18, side * 4.87)
        put(face, 3.58 - i * 0.38, 0.23, 0.23, 0.09, [0x512425, 0x59451e, 0x00e693][i])
        put(face, 3.74 - i * 0.38, 0.3, 0.05, 0.28, dark)
      }
    }
  }
  for (let m = 21; m < road.length; m += 31) {
    if ((m > 875 && m < 934) || Math.abs(road.at(m).curvature) > 0.035) continue
    for (const side of [-1, 1]) {
      if (reduced && side < 0) continue
      const post = road.point(m, side * 5.48)
      put(post, 4.2, 0.119, 8.4, 0.119, grey)
      put(post, 0.69, 0.22, 1.38, 0.22, dark)
      put(road.point(m, side * 4.24), 8.34, 2.6, 0.09, 0.1, grey)
      const light = road.point(m, side * 2.98)
      put(light, 8.33, 0.98, 0.18, 0.43, dark)
      put(light, 8.23, 0.86, 0.055, 0.37, ivory)
    }
  }
  for (const [start, end, offset] of [
    [6, 45, 8.85],
    [256, 300, 8.8],
  ]) {
    for (const side of [-1, 1]) {
      for (let m = start; m < end; m += 1.5) {
        const p = road.point(m, side * offset)
        put(p, 0.68, 0.085, 1.24, 0.085, dark)
        for (const h of [0.48, 0.83, 1.26]) put(p, h, 0.085, 0.075, 1.62, dark)
      }
    }
  }

  // Low race barriers on open stretches; chevrons face the incoming car.
  for (let m = 0; m < road.length; m += 3) {
    if (m > 878 && m < 929) continue
    const bend = Math.abs(road.at(m).curvature) > 0.034
    for (const side of [-1, 1]) {
      if (!bend && m % 90 >= 48 && m > 95 && m < road.length - 50) continue
      const d = road.railAt(m, side)
      const a = road.point(m, d),
        b = road.point(m + 3, d)
      const length = Math.hypot(a.x - b.x, a.z - b.z)
      const h = Math.atan2(b.x - a.x, a.z - b.z)
      const p = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, h }
      put(p, 0.19, 0.56, 0.4, length - 0.025, 0x8c8c86)
      if (!reduced) {
        for (const direction of [-1, 1]) {
          const dist = direction * length * 0.29
          box(p.x + dist * Math.sin(h), 0.07, p.z - dist * Math.cos(h), 0.565, 0.15, 0.24, -h, 0x393a3c)
        }
      }
      put(p, 0.51, 0.33, 0.46, length - 0.025, 0xcacac3)
      put(p, 0.73, 0.36, 0.09, length - 0.02, m % 6 === 0 ? 0xe43423 : ivory)
      if (m % 6 === 0) put(lateralPoint(p, -side * 0.18), 0.54, 0.02, 0.22, 0.4, 0xd93628)
    }
  }
  for (const [m, side] of [
    [194, -1],
    [425, 1],
    [848, -1],
    [1293, 1],
    [1320, -1],
    [1637, 1],
    [1961, 1],
    [1980, -1],
  ]) {
    const p = road.point(m, -side * 5.12)
    p.h = road.at(m - 16).h
    put(p, 1.49, 3.5, 0.92, 0.16, dark)
    for (const d of [-1.34, 1.34]) put(lateralPoint(p, d), 0.63, 0.1, 1.21, 0.14, grey)
    p.x -= Math.sin(p.h) * 0.09
    p.z += Math.cos(p.h) * 0.09
    board(scene, p, 3.46, 0.88, 1.49, arrows(side))
  }
}

// Bake a shared cycle silhouette, then instance it between the mapped racks.
function bicycles(scene, racks, random, box, reduced) {
  const map = canvasTexture(384, 256, (c) => {
    c.lineJoin = 'round'
    function line(color, w, ...points) {
      c.strokeStyle = color
      c.lineWidth = w
      c.beginPath()
      for (const p of points) c.lineTo(...p)
      c.stroke()
    }
    for (const x of [80, 304]) {
      for (let i = 0; i < 14; i++)
        line('#545659', 1, [x, 182], [x + 69 * Math.cos(i * 0.45), 182 + 69 * Math.sin(i * 0.45)])
      c.strokeStyle = '#1a1d1e'
      c.lineWidth = 9
      c.beginPath()
      c.arc(x, 182, 69, 0, Math.PI * 2)
      c.stroke()
    }
    line('#312925', 8, [80, 182], [184, 182], [260, 82], [148, 82], [80, 182], [148, 82], [184, 182])
    line('#1f3439', 7, [304, 182], [247, 38], [289, 28])
    line('#202327', 8, [154, 95], [134, 47])
    line('#252525', 15, [109, 45], [166, 45])
    line('#e6d7cb', 4, [284, 27], [301, 25])
    line('#bf2616', 9, [71, 101], [82, 101])
  })
  const material = new T.MeshLambertMaterial({ map, alphaTest: 0.32, side: T.DoubleSide })
  const plane = new T.PlaneGeometry(2, 1.32)
  const pose = new T.Object3D()
  for (const [x, z, length, yaw] of racks) {
    const count = Math.ceil(length / (reduced ? 1.6 : 1.03))
    const bikes = new T.InstancedMesh(plane, material, count)
    for (let j = 0; j < count; j++) {
      const offset = length * ((j + 0.5) / count - 0.5)
      const a = x + offset * Math.cos(yaw),
        b = z + offset * Math.sin(yaw)
      pose.rotation.y = -yaw + 1.17 + random() * 0.46
      pose.position.set(a, 0.765, b)
      pose.updateMatrix()
      bikes.setMatrixAt(j, pose.matrix)
      box(a, 0.46, b, 0.042, 0.75, 0.042, 0, 0x575f65)
    }
    box(x, 0.84, z, length, 0.045, 0.045, -yaw, 0x767b80)
    bikes.castShadow = true
    scene.add(bikes)
  }
}

// Fabric banners fixed to their poles, with a shallow wave across the cloth.
function flags(scene, road, put) {
  const sweden = new T.MeshLambertMaterial({
    side: T.DoubleSide,
    map: canvasTexture(256, 160, (c) => {
      c.fillStyle = '#0068aa'
      c.fillRect(0, 0, 256, 160)
      c.fillStyle = '#ffcf12'
      c.fillRect(80, 0, 32, 160)
      c.fillRect(0, 64, 256, 32)
    }),
  })
  const fabric = new T.PlaneGeometry(2.4, 1.5, 14, 3)
  const position = fabric.getAttribute('position')
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) + 1.2
    position.setXYZ(i, x, position.getY(i) - x * x * 0.065, 0.17 * Math.sin(x * 4))
  }
  fabric.computeVertexNormals()
  for (const [m, side] of [
    [46, 1],
    [56, 1],
    [66, 1],
    [151, -1],
    [222, 1],
    [335, -1],
    [808, 1],
    [1012, 1],
    [2080, -1],
    [2247, 1],
    [2258, 1],
  ]) {
    const p = road.point(m, side * 7.25)
    put(p, 3.2, 0.065, 6.4, 0.065, 0xc5c6be)
    const flag = new T.Mesh(fabric, sweden)
    flag.position.set(p.x, 5.57, p.z)
    flag.rotation.y = 0.42
    flag.castShadow = true
    scene.add(flag)
  }
}
