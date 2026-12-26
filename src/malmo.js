import * as T from 'three'
import { canvasTexture, landmark, texture } from './graphics.js'
import { blocks } from './malmo-buildings.js'
import { street } from './malmo-street.js'

const origins = {
  station: [13, 55.609],
  borshus: [12.998557, 55.608492],
  orkanen: [12.995411, 55.6107909],
  posthuset: [12.998915, 55.610049],
  story: [12.99518925, 55.61184495],
  live: [12.9936, 55.6073],
  torso: [12.976303, 55.613284],
  bridge: [12.9937137, 55.61259375],
  lighthouse: [12.9959053, 55.6125257],
}

// A single world-space contact layer keeps façades and trees grounded even
// on phones without shadow mapping. The frame covers the whole extract.
function pavementShade(data, reduced) {
  const scale = reduced ? 1 : 2
  const t = canvasTexture(2048 * scale, 1024 * scale, (c) => {
    c.scale(scale, scale)
    c.fillStyle = '#fff'
    c.fillRect(0, 0, 2048, 1024)
    c.translate(1728, 812)
    c.lineJoin = 'round'
    for (const b of data.buildings) {
      const path = new Path2D()
      for (const [x, z] of b.ring) path.lineTo(x, z)
      path.closePath()
      c.fillStyle = '#535353'
      c.fill(path)
      for (const size of [13, 7, 4, 2]) {
        c.lineWidth = size
        c.strokeStyle = '#1111113b'
        c.stroke(path)
      }
    }
    for (const [x, z] of data.trees) {
      const g = c.createRadialGradient(x, z, 0.12, x, z, 4.3)
      g.addColorStop(0, '#151515d0')
      g.addColorStop(0.3, '#15151558')
      g.addColorStop(1, '#15151500')
      c.fillStyle = g
      c.fillRect(x - 5, z - 5, 10, 10)
    }
  })
  t.colorSpace = T.NoColorSpace
  t.channel = 1
  return t
}

// Batch each material into one indexed surface. Holes include harbour basins,
// canal islands and the two roundabouts. Vertical skirts form curbs and quays.
function surface(scene, polygons, y, depth, map, color, scale, aoMap) {
  const position = [],
    uv1 = [],
    uv = [],
    indices = [],
    colors = []
  function vertex([x, z], height, tone) {
    position.push(x, height, z)
    uv.push(x / scale, z / scale)
    uv1.push((x + 1728) / 2048, 1 - (z + 812) / 1024)
    colors.push(tone, tone, tone)
  }
  for (const polygon of polygons) {
    const [outer, ...holes] = polygon.map((r) => r.map((p) => new T.Vector2(...p)))
    const start = position.length / 3
    for (const r of polygon) for (const p of r) vertex(p, y, 1)
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(outer, holes))
      indices.push(start + c, start + b, start + a)
    if (!depth) continue
    for (const ring of polygon)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i],
          b = ring[(i + 1) % ring.length],
          k = position.length / 3
        vertex(a, y, 0.66)
        vertex(b, y, 0.66)
        vertex(b, y - depth, 0.12)
        vertex(a, y - depth, 0.12)
        indices.push(k, k + 1, k + 2, k, k + 2, k + 3)
      }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  g.setAttribute('uv1', new T.Float32BufferAttribute(uv1, 2))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  const mesh = new T.Mesh(
    g,
    new T.MeshLambertMaterial({ map, aoMap, color, side: T.DoubleSide, vertexColors: true }),
  )
  mesh.receiveShadow = true
  scene.add(mesh)
}

function paving(random) {
  const map = canvasTexture(512, 512, (c) => {
    c.fillStyle = '#6c6966'
    c.fillRect(0, 0, 512, 512)
    for (let j = 0; j < 16; j++)
      for (let i = -1; i < 8; i++) {
        const x = i * 64 + (j % 2) * 32,
          y = j * 32
        c.fillStyle = '#e4dfd6'
        c.fillRect(x, y, 63, 31)
        const v = Math.round(155 + random() * 24)
        c.fillStyle = 'rgb(' + v + ',' + (v - 3) + ',' + (v - 7) + ')'
        c.fillRect(x + 1, y + 1, 62, 30)
      }
    for (let i = 0; i < 40000; i++) {
      c.fillStyle = i % 2 ? '#ffffff19' : '#00000023'
      c.fillRect(random() * 512, random() * 512, 1, 1)
    }
  })
  map.anisotropy = 4
  map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}

function water(scene, ships, box, random) {
  const normal = canvasTexture(512, 512, (c) => {
    c.fillStyle = '#8080ff'
    c.fillRect(0, 0, 512, 512)
    for (let i = 0; i < 19000; i++) {
      c.fillStyle = 'rgb(' + (110 + random() * 36) + ',' + (70 + random() * 116) + ',245)'
      c.fillRect(random() * 512, random() * 512, random() * 14, 1 + random() * 3)
    }
  })
  normal.colorSpace = T.NoColorSpace
  normal.wrapS = normal.wrapT = T.RepeatWrapping
  normal.repeat.set(240, 240)
  const sea = new T.Mesh(
    new T.PlaneGeometry(5000, 5000),
    new T.MeshStandardMaterial({
      color: 0x144956,
      roughness: 0.17,
      metalness: 0.24,
      normalMap: normal,
      normalScale: new T.Vector2(0.45, 0.52),
    }),
  )
  sea.rotation.x = -Math.PI / 2
  sea.position.y = -1.65
  scene.add(sea)
  for (const [x, z, l, w, h] of ships) {
    const part = (s, y, d, a, b, c, color) =>
      box(x + s * Math.cos(h) - d * Math.sin(h), y, z + s * Math.sin(h) + d * Math.cos(h), a, b, c, -h, color)
    part(0, -1, 0, l, 2.3, w, 0x153349)
    part(0, -0.06, 0, l + 0.2, 0.32, w + 0.1, 0xcc4c34)
    part(-2, 1, 0, l * 0.65, 2, w * 0.86, 0xf5edd4)
    part(-2, 1.4, 0, l * 0.65 + 0.02, 0.7, w * 0.87, 0x283e47)
    part(-2, 2, 0, l * 0.68, 0.25, w * 0.95, 0xe9e4d9)
    part(3, 3, 0, 5, 2, 4, 0xf5edd4)
    part(3, 3.4, 0, 5.1, 1, 4.1, 0x253641)
    part(-4, 3.5, 0, 1.9, 3, 2, 0x262928)
    part(3, 6, 0, 0.13, 6, 0.13, 0x53595c)
    for (let i = -9; i <= 9; i++) part(i, 1, 0, 0.12, 1.9, w * 0.89, 0xf6f2de)
  }
  return () => {
    normal.offset.x = (performance.now() * 0.000019) % 1
  }
}

// Cull groups of repeated street furniture rather than individual fixtures.
function instances(scene, foliage, reduced) {
  const groups = new Map()
  const cube = new T.BoxGeometry()
  const plane = new T.PlaneGeometry()
  const solid = new T.MeshLambertMaterial()
  const leaves = new T.MeshLambertMaterial({ map: foliage, alphaTest: 0.52, side: T.DoubleSide })
  const transform = new T.Object3D()
  function add(x, y, z, w, h, d, yaw, color, tree = false) {
    const key = [Math.floor(x / 160), Math.floor(z / 160), tree].join(',')
    if (!groups.has(key)) groups.set(key, [])
    transform.position.set(x, y, z)
    transform.rotation.y = yaw
    transform.scale.set(w, h, d)
    transform.updateMatrix()
    groups.get(key).push({ matrix: transform.matrix.clone(), color, tree })
  }
  function flush() {
    const batches = []
    for (const items of groups.values()) {
      const tree = items[0].tree
      const mesh = new T.InstancedMesh(tree ? plane : cube, tree ? leaves : solid, items.length)
      items.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, new T.Color(color))
      })
      mesh.castShadow = true
      mesh.receiveShadow = !tree
      mesh.computeBoundingSphere()
      scene.add(mesh)
      batches.push(mesh)
    }
    return (p) => {
      for (const mesh of batches) {
        const { center, radius } = mesh.boundingSphere
        mesh.visible = Math.hypot(p.x - center.x, p.z - center.z) < (reduced ? 245 : 445) + radius
      }
    }
  }
  return { add, flush }
}

export async function harbour(scene, road, geo, data, reduced, track, gates) {
  const landmarks = []
  const models = Object.entries(origins).map(async ([name, [lon, lat]]) => {
    const model = await landmark(name)
    model.position.set((lon - geo.lon) * geo.sx, 0, (geo.lat - lat) * geo.sz)
    model.traverse((o) => {
      if (!o.isMesh) return
      o.receiveShadow = o.castShadow = true
      if (o.material.map) o.material.map.anisotropy = reduced ? 2 : 8
    })
    landmarks.push({ model, range: name === 'torso' ? 2000 : name === 'live' ? 1100 : reduced ? 405 : 710 })
    scene.add(model)
  })
  const [sky, asphalt, grass, foliage] = await Promise.all([
    texture('sky.jpg'),
    texture('aerial_asphalt_01.jpg'),
    texture('aerial_grass_rock.jpg'),
    texture('linden.webp'),
    ...models,
  ])
  if (data.origin[0] !== geo.lon || data.origin[1] !== geo.lat) throw Error('Mismatched Malmö coordinates')
  let seed = 74
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  sky.mapping = T.EquirectangularReflectionMapping
  scene.background = scene.environment = sky
  scene.environmentIntensity = 0.67
  scene.fog = new T.FogExp2(0xc0d3df, 0.00128)
  const sun = new T.DirectionalLight(0xffe4b5, 3.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.035
  sun.shadow.bias = -0.00022
  Object.assign(sun.shadow.camera, { left: -48, right: 48, bottom: -48, top: 48, near: 1, far: 240 })
  sun.shadow.camera.updateProjectionMatrix()
  scene.add(sun, sun.target, new T.HemisphereLight(0xd2e5ff, 0xcfb69e, 1.6))
  const { add, flush } = instances(scene, foliage, reduced)
  const ripple = water(scene, data.ships, add, random)
  const shade = pavementShade(data, reduced)
  surface(scene, data.ground, -0.038, 2.1, asphalt, 0xaeb4b9, 8, shade)
  surface(scene, data.walks, 0.095, 0.16, paving(random), 0xe1dcd6, 5, shade)
  surface(scene, data.grass, 0.122, 0, grass, 0x98bc60, 9, shade)
  surface(scene, data.cycles, 0.135, 0, asphalt, 0xd9a993, 6, shade)
  blocks(scene, data.buildings, add, random, reduced)
  track(scene, road, { asphalt }, { painted: false })
  gates(scene, road)
  street(scene, road, data, add, random, reduced)
  const show = flush()
  return (s) => {
    const p = road.at(s + 19)
    sun.target.position.set(p.x, 0, p.z)
    sun.position.set(p.x - 68, 72, p.z + 50)
    for (const { model, range } of landmarks)
      model.visible = Math.hypot(p.x - model.position.x, p.z - model.position.z) < range
    ripple()
    show(p)
  }
}
