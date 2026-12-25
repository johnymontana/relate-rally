import * as T from 'three'
import { gridHeight, occupied } from './geo/m70.js'
import { inside } from './geo/roads.js'
import { canvasTexture } from './graphics.js'

// Paved forecourt digitized from IGN BD ORTHO, including the parking
// strip and northern fork. This is scenery, never a routable junction.
const forecourt = [
  [7.39111, 43.97798],
  [7.39151, 43.97772],
  [7.39144, 43.97831],
  [7.39199, 43.97831],
  [7.3917, 43.97776],
  [7.39186, 43.97762],
  [7.3918, 43.97751],
  [7.39194, 43.97701],
  [7.39179, 43.97686],
  [7.39163, 43.97691],
  [7.39153, 43.97748],
  [7.39133, 43.97756],
  [7.3908, 43.97763],
  [7.39091, 43.97782],
]

function facade(landmark) {
  const map = canvasTexture(256, 256, (c) => {
    c.fillStyle = landmark ? '#eddaba' : '#d2c5b4'
    c.fillRect(0, 0, 256, 256)
    c.fillStyle = landmark ? '#774133' : '#55554a'
    c.fillRect(0, 235, 256, 21)
    for (const x of [36, 172]) c.fillRect(x, 62, 45, 120)
    c.fillStyle = '#413733'
    c.fillRect(82, 56, 90, 132)
    c.fillStyle = '#364755'
    c.fillRect(88, 62, 78, 120)
    c.fillStyle = '#b5b3a6'
    c.fillRect(125, 62, 4, 120)
    c.fillRect(88, 106, 78, 5)
    c.fillRect(71, 185, 111, 9)
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  return new T.MeshLambertMaterial({ map, side: T.DoubleSide })
}

// A vertical skirt below the lowest ground control anchors sloping sites.
// Wall UVs repeat per bay and storey, not once across the whole footprint.
export function shell(ring, ground, height) {
  const levels = ring.map(([x, z]) => ground(x, z).y)
  const floor = Math.min(...levels),
    top = Math.max(floor + height, Math.max(...levels) + 1)
  const positions = [],
    uv = [],
    indices = []
  const sill = Math.max(...levels) + 0.15
  const floors = Math.max(1, Math.round((top - sill) / 3.25))
  for (let i = 0; i < ring.length; i++) {
    const [x, z] = ring[i],
      [u, v] = ring[(i + 1) % ring.length]
    const bays = Math.max(1, Math.round(Math.hypot(u - x, v - z) / 3.4))
    const start = positions.length / 3
    positions.push(x, floor - 3, z, u, floor - 3, v, x, sill, z, u, sill, v, x, top, z, u, top, v)
    // Keep the foundation in the solid trim strip of the facade texture.
    uv.push(0, 0.04, bays, 0.04, 0, 0.04, bays, 0.04, 0, floors, bays, floors)
    for (const j of [start, start + 2]) indices.push(j, j + 1, j + 2, j + 1, j + 3, j + 2)
  }
  const walls = new T.BufferGeometry()
  walls.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  walls.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  walls.setIndex(indices)
  walls.computeVertexNormals()
  const points = ring.map(([x, z]) => new T.Vector2(x, -z))
  const roof = new T.ExtrudeGeometry(new T.Shape(points), { bevelEnabled: false, depth: 0.38 })
  roof.rotateX(-Math.PI / 2)
  roof.translate(0, top - 0.06, 0)
  return { walls, roof, top }
}

function lodge(scene, b, geo, land, material, roofMaterial, landmark) {
  const ring = b.ring.map(([lon, lat]) => [(lon - geo.lon) * geo.sx, (geo.lat - lat) * geo.sz])
  const { walls, roof, top } = shell(ring, land.ground, b.height)
  const group = new T.Group()
  group.name = b.id
  group.add(new T.Mesh(walls, material), new T.Mesh(roof, roofMaterial))
  if (landmark) {
    const [a, b, c, d] = ring
    // The front faces the forecourt. A pitched metal roof and a sign
    // identify the mapped POI. These details are artistic approximations.
    const w = Math.hypot(b[0] - a[0], b[1] - a[1])
    const depth = Math.hypot(d[0] - a[0], d[1] - a[1])
    const yaw = -Math.atan2(b[1] - a[1], b[0] - a[0])
    const ridge = new T.Shape()
    ridge.moveTo(-depth / 2 - 0.55, 0)
    ridge.lineTo(0, 2.1)
    ridge.lineTo(depth / 2 + 0.55, 0)
    const cap = new T.Mesh(new T.ExtrudeGeometry(ridge, { depth: w + 1, bevelEnabled: false }), roofMaterial)
    cap.geometry.translate(0, 0, -(w + 1) / 2)
    cap.rotation.y = yaw + Math.PI / 2
    cap.position.set((a[0] + c[0]) / 2, top + 0.3, (a[1] + c[1]) / 2)
    group.add(cap)
    const sign = new T.Mesh(
      new T.PlaneGeometry(w * 0.84, 1.28),
      new T.MeshLambertMaterial({
        map: canvasTexture(768, 96, (ctx) => {
          ctx.fillStyle = '#632e25'
          ctx.fillRect(0, 0, 768, 96)
          ctx.fillStyle = '#fff3d5'
          ctx.font = 'bold 66px serif'
          ctx.textAlign = 'center'
          ctx.fillText('LES CHAMOIS', 384, 71)
        }),
      }),
    )
    sign.rotation.y = yaw
    sign.position.set(
      (a[0] + b[0]) / 2 + Math.sin(yaw) * 0.09,
      top - 3.4,
      (a[1] + b[1]) / 2 + Math.cos(yaw) * 0.09,
    )
    group.add(sign)
  }
  for (const mesh of group.children) mesh.castShadow = mesh.receiveShadow = true
  scene.add(group)
}

// One stable sample per height cell, independent of section order, quality
// or direction. Crown clearance is checked against the nearest road sample.
export function forestTrees(pack, geo, ground) {
  const trees = []
  if (!pack.heights?.length) return trees
  const [w, s, e, n] = pack.bounds
  let seed = pack.seed
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  pack.heights.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) {
      const lon = w + ((i + 0.2 + random() * 0.6) * (e - w)) / row.length
      const lat = n - ((j + 0.2 + random() * 0.6) * (n - s)) / pack.heights.length
      const h = parseInt(row[i], 36)
      const yaw = random() * Math.PI
      if (h < 5 || inside([lon, lat], forecourt)) continue
      const x = (lon - geo.lon) * geo.sx,
        z = (geo.lat - lat) * geo.sz
      const g = ground(x, z)
      const width = Math.min(h * 0.46, 9)
      if (g.d < g.width + width / 2 + 1 || occupied(pack.buildings, lon, lat, width / 2 + 1)) continue
      trees.push({ x, z, y: g.y, h, width, yaw })
    }
  })
  return trees
}

export function summitScene(scene, road, geo, land, maps) {
  const pack = road.geography
  if (!pack?.bounds && !pack?.buildings?.length) return null
  const buildings = pack.buildings ?? []
  const coords = ({ x, z }) => [geo.lon + x / geo.sx, geo.lat - z / geo.sz]
  const paved = (p) => {
    const [x, y] = coords(p)
    return x >= 7.3908 && x <= 7.392 && y >= 43.97686 && y <= 43.97831 && inside([x, y], forecourt)
  }
  if (buildings.length) {
    const wall = facade(false)
    const roof = new T.MeshLambertMaterial({ color: 0x584f4d, side: T.DoubleSide })
    for (const b of buildings) {
      // The pitched roof and sign were designed specifically for this footprint.
      const landmark = b.id === 'BATIMENT0000000328055978' && pack.landmarks.some((p) => p.id === b.id)
      lodge(scene, b, geo, land, landmark ? facade(true) : wall, roof, landmark)
    }
  }
  const trees = forestTrees(pack, geo, land.ground)
  if (trees.length) {
    const mesh = new T.InstancedMesh(
      new T.PlaneGeometry(1, 1),
      new T.MeshLambertMaterial({
        map: maps.fir,
        alphaTest: 0.49,
        side: T.DoubleSide,
        color: 0xbed0c0,
      }),
      trees.length * 2,
    )
    const obj = new T.Object3D()
    trees.forEach(({ x, y, z, h, width, yaw }, i) => {
      obj.position.set(x, y + h * 0.42, z)
      obj.scale.set(width, h, 1)
      for (let j = 0; j < 2; j++) {
        obj.rotation.y = yaw + (j * Math.PI) / 2
        obj.updateMatrix()
        mesh.setMatrixAt(i * 2 + j, obj.matrix)
      }
    })
    mesh.castShadow = true
    scene.add(mesh)
  }
  return {
    paved,
    apron: (p) => paved(p) || occupied(buildings, ...coords(p), 2),
    covered: (p) =>
      gridHeight(pack, ...coords(p)) !== null || paved(p) || occupied(buildings, ...coords(p), 6),
  }
}
