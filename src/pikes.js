import * as T from 'three'
import { clamp, wrap } from './drive.js'
import { canvasTexture, texture } from './graphics.js'
import { earth } from './geo/ground.js'
import { pikesBuildings } from './pikes-buildings.js'
import { stitch } from './terrain-color.js'

// Make both road materials from the same snow. Parallel ruts follow the
// driving frame, so they remain continuous through every change of grip.
function ruts(powder, ice, random) {
  const map = canvasTexture(1024, 1024, (c, w, h) => {
    c.drawImage(powder.image, 0, 0, w, h)
    c.fillStyle = ice ? '#39618366' : '#e2f2ff55'
    c.fillRect(0, 0, w, h)
    for (const x of [146, 379, 645, 878]) {
      const gradient = c.createLinearGradient(x - 85, 0, x + 85, 0)
      for (const [at, opacity] of [
        [0, 0],
        [0.3, 0.08],
        [0.48, 0.21],
        [0.65, 0.14],
        [1, 0],
      ]) {
        gradient.addColorStop(at, 'rgba(41,54,76,' + opacity + ')')
      }
      c.fillStyle = gradient
      c.fillRect(x - 85, 0, 170, h)
      for (let i = 0; i < 900; i++) {
        const a = x + (random() + random() - 1) * 68
        const y = random() * h
        const l = random() ** 2 * 190
        c.fillStyle = random() > 0.42 ? '#1e39521a' : '#f8ffff44'
        c.fillRect(a, y, random() * 2, l)
        if (y + l > h) c.fillRect(a, y - h, 2, l)
      }
      c.strokeStyle = '#1c34412b'
      for (let y = 0; y < h; y += 12) {
        c.beginPath()
        c.moveTo(x - 17, y)
        c.lineTo(x, y + 7)
        c.lineTo(x + 17, y)
        c.stroke()
      }
    }
    if (ice) {
      for (let i = 0; i < 40; i++) {
        let x = random() * w,
          y = random() * h
        const angle = random() * Math.PI * 2
        c.beginPath()
        c.moveTo(x, y)
        for (let j = 0; j < 14; j++) {
          const a = angle + (random() - 0.5) * 1.8
          x += Math.cos(a) * 12
          y += Math.sin(a) * 12
          c.lineTo(x, y)
        }
        c.strokeStyle = '#ddfaff66'
        c.lineWidth = random() * 1.4
        c.stroke()
      }
    }
  })
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.anisotropy = powder.anisotropy
  return map
}

function bank(p, side) {
  const edge = side < 0 ? p.left : p.right
  const crest =
    0.33 + 0.11 * Math.sin(p.m * 0.7 + side) + 0.1 * Math.sin(p.m * 0.23 - side) + 0.08 * Math.cos(p.m * 3.7)
  return [
    [edge * side, -0.004, 0, 0.72],
    [(edge + 0.22) * side, 0.025, 0.08, 0.92],
    [(edge + 0.49) * side, crest * 0.76, 0.16, 1.35],
    [(edge + 0.87) * side, crest, 0.34, 1.6],
    [(edge + 1.47) * side, crest * 0.74, 0.56, 1.48],
    [(edge + 2.6) * side, -0.42, 0.96, 1.12],
  ]
}

// One slope mask for terrain and granite outcrops. Snow clings to ledges
// and the rough upper faces, leaving the steep faces in warm granite.
function snowLine(rock, powder, boulders = false) {
  const mat = new T.MeshLambertMaterial({ map: rock })
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.powder = { value: powder }
    shader.fragmentShader =
      'uniform sampler2D powder;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec3 granite = texture2D(map,vMapUv).rgb;
      vec3 snow = texture2D(powder, vMapUv*1.7).rgb;
      float slope = inverseTransformDirection(normalize(vNormal), viewMatrix).y;
      float exposure = slope + 0.30*(granite.r-.25) + 0.12*(snow.b-.44);
      float cover = smoothstep(${boulders ? '.53,.78' : '.74,.97'},exposure);
      diffuseColor.rgb *= mix(granite * vec3(.85,.60,.47), snow * vec3(1.43,1.59,1.75), cover);
    `,
      )
  }
  mat.customProgramCacheKey = () => (boulders ? 'snowcaps' : 'snowfields')
  return mat
}

// Draw the surveyed mountain out to the haze. Only patches beside the
// highway need the fine road cuts. Duplicate the perimeter below ground
// to hide tiny gaps where two different sampling steps meet.
function slopes(scene, land, material, reduced) {
  const size = 192
  const fine = new Set(),
    tiles = new Map()
  const key = (x, z) => x * 100000 + z
  for (let i = 0; i < land.samples.length; i += 9) {
    const p = land.samples[i]
    for (const dx of [-24, 24])
      for (const dz of [-24, 24]) {
        fine.add(key(Math.floor((p.x + dx) / size), Math.floor((p.z + dz) / size)))
      }
  }
  const range = reduced ? 1800 : 2700
  const count = Math.ceil(range / size)
  for (let i = 0; i < land.samples.length; i += 55) {
    const p = land.samples[i]
    const u = Math.floor(p.x / size),
      v = Math.floor(p.z / size)
    for (let x = u - count; x <= u + count; x++)
      for (let z = v - count; z <= v + count; z++) {
        const id = key(x, z)
        if (!tiles.has(id)) tiles.set(id, { x, z, id })
      }
  }
  function patch(tile, n) {
    const geom = new T.PlaneGeometry(size, size, n + 2, n + 2)
    const { position, uv } = geom.attributes
    for (let k = 0; k < position.count; k++) {
      const i = (k % (n + 3)) - 1,
        j = Math.floor(k / (n + 3)) - 1
      const x = size * (tile.x + clamp(i / n, 0, 1))
      const z = size * (tile.z + clamp(j / n, 0, 1))
      const y = land.ground(x, z).y
      position.setXYZ(k, x, y, z)
      uv.setXY(k, x / 11 + y / 31, z / 11 + y / 15)
    }
    geom.computeVertexNormals()
    // Derive shared edge normals from the DEM, excluding the vertical skirts.
    stitch(geom, n, () => n, land.ground)
    const mesh = new T.Mesh(geom, material)
    mesh.receiveShadow = n > 8
    scene.add(mesh)
    return mesh
  }
  for (const tile of tiles.values()) {
    tile.far = patch(tile, 8)
    if (fine.has(tile.id)) tile.near = patch(tile, reduced ? 80 : 96)
  }
  return (p) => {
    for (const tile of tiles.values()) {
      const d = (p.x - (tile.x + 0.5) * size) ** 2 + (p.z - (tile.z + 0.5) * size) ** 2
      const close = d < (reduced ? 225 : 320) ** 2
      if (tile.near) tile.near.visible = close
      tile.far.visible = d < range ** 2 && !(tile.near && close)
    }
  }
}

function board(text, caption) {
  return new T.MeshLambertMaterial({
    map: canvasTexture(768, 256, (c, w, h) => {
      c.fillStyle = '#412c24'
      c.fillRect(0, 0, w, h)
      c.fillStyle = c.strokeStyle = '#fff8dd'
      c.lineWidth = 6
      c.strokeRect(12, 12, w - 24, h - 24)
      c.textAlign = 'center'
      c.font = '700 105px Barlow Condensed'
      c.fillText(text, w / 2, 137, w - 76)
      c.font = '700 42px Barlow'
      c.fillText(caption, w / 2, 205, w - 62)
    }),
  })
}

function signs(scene, road, geo) {
  const postMat = new T.MeshLambertMaterial({ color: 0x5d4531 })
  const post = new T.BoxGeometry(0.14, 2.5, 0.14)
  const panel = new T.BoxGeometry(3.6, 1.2, 0.14)
  for (const [m, label] of [
    [25, 'PIKES PEAK'],
    [1510, 'BLACK BEAR'],
    [3190, 'ELK'],
    [3850, 'HALFWAY PICNIC'],
    [7940, 'BOBCAT'],
    [8880, 'GLEN COVE'],
    [9140, 'BIGHORN'],
    [13750, 'DEVIL’S PLAYGROUND'],
    [14820, 'VIEWPOINT'],
    [17240, 'BOULDER PARK'],
    [road.length - 32, 'SUMMIT'],
  ]) {
    const p = road.point(m, road.widthAt(m, 1) + 2.4)
    const elevation = Math.round((p.y + geo.alt) * 3.28084)
    const group = new T.Group()
    group.position.set(p.x, p.y, p.z)
    group.rotation.y = -p.h - 0.28
    for (const side of [-1, 1]) {
      const mesh = new T.Mesh(post, postMat)
      mesh.position.set(side * 1.26, 1, 0)
      group.add(mesh)
    }
    const mesh = new T.Mesh(panel, board(label, 'ELEVATION   ' + elevation.toLocaleString('en-US') + '   FT'))
    mesh.position.set(0, 2.25, 0.13)
    mesh.castShadow = true
    group.add(mesh)
    scene.add(group)
  }
}

// Batch each belt along the climb. Cull in world space so a switchback
// opposite the player stays populated, even when it is miles ahead.
function roadside(scene, road, geo, land, maps, reduced, random, occupied) {
  const box = new T.BoxGeometry()
  const plane = new T.PlaneGeometry()
  const metal = new T.MeshLambertMaterial()
  const stone = new T.IcosahedronGeometry(1, reduced ? 0 : 1)
  const vertices = stone.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i),
      y = vertices.getY(i),
      z = vertices.getZ(i)
    const j = 1 + 0.19 * Math.sin(x * 7 + y * 11 + z * 4)
    vertices.setXYZ(i, j * x, j * Math.sign(y) * Math.sqrt(Math.abs(y)), j * z)
  }
  stone.computeVertexNormals()
  // Soften the broken edges of the granite, preserving the large facets.
  const normal = stone.attributes.normal
  const axis = new T.Vector3()
  for (let i = 0; i < normal.count; i++) {
    axis.fromBufferAttribute(vertices, i).normalize().multiplyScalar(0.52)
    axis.add(new T.Vector3().fromBufferAttribute(normal, i)).normalize()
    normal.setXYZ(i, axis.x, axis.y, axis.z)
  }
  const rock = snowLine(maps.rock, maps.powder, true)
  const fir = new T.MeshLambertMaterial({ map: maps.spruce, alphaTest: 0.54, side: T.DoubleSide })
  const arrow = new T.MeshLambertMaterial({
    map: canvasTexture(128, 160, (c, w, h) => {
      c.fillStyle = '#ffbb00'
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#191613'
      c.fill(new Path2D('M6 0H64L122 80 64 160H6L62 80Z'))
    }),
    side: T.DoubleSide,
  })
  const object = new T.Object3D()
  const belts = []
  for (let start = -18; start < road.length + 15; start += 144) {
    const batches = new Map()
    function add(mat, geometry, p, w, h, l, yaw = 0, color = 0xffffff, pitch = 0) {
      if (!batches.has(mat)) batches.set(mat, { geometry, items: [] })
      object.position.copy(p)
      object.scale.set(w, h, l)
      object.rotation.set(pitch, -yaw, 0, 'YXZ')
      object.updateMatrix()
      batches.get(mat).items.push([object.matrix.clone(), color])
    }
    for (let m = start; m < Math.min(start + 144, road.length + 15); m += 3) {
      const turn = wrap(road.at(m + 12).h - road.at(m - 9).h)
      for (const side of [-1, 1]) {
        const rail = road.railAt(m, side)
        const p = road.point(m, rail)
        const above = geo.alt + p.y
        const out = road.point(m, side * 12)
        const cliff = land.ground(out.x, out.z).y < p.y - 1.25
        const corner = side * turn < -0.29
        const at = (y) => ({ x: p.x, y: p.y + y, z: p.z })
        if (cliff || corner || m < 55 || m > road.length - 45) {
          const q = road.point(m + 3, rail)
          const d = Math.hypot(q.x - p.x, p.z - q.z)
          const length = Math.hypot(d, q.y - p.y)
          const angle = Math.atan2(q.x - p.x, p.z - q.z)
          add(metal, box, at(0.25), 0.13, 1.1, 0.13, angle, 0x606675)
          for (const [rise, h, color] of [
            [0.6, 0.31, 0x8994a2],
            [0.77, 0.08, 0xf6fcff],
            [0.49, 0.064, 0x575d6c],
          ]) {
            add(
              metal,
              box,
              { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 + rise, z: (p.z + q.z) / 2 },
              0.16,
              h,
              length + 0.05,
              angle,
              color,
              Math.atan2(q.y - p.y, d),
            )
          }
        }
        if (corner && m % 12 === 0) {
          add(metal, box, at(0.87), 0.086, 2, 0.09, p.h, 0x64656a)
          add(arrow, plane, at(1.8), -0.8 * side, 1, 1, p.h + side * 0.4)
        } else if (m % 24 === 0) {
          add(metal, box, at(0.84), 0.067, 1.92, 0.067, p.h, 0xff4b10)
          for (const h of [1.32, 1.6]) add(metal, box, at(h), 0.078, 0.12, 0.078, p.h, 0xffffed)
        }
        if (above < 3610) {
          for (let j = 0; j < (reduced ? 4 : 7); j++) {
            const t = road.point(m + random() * 3, side * (7 + random() ** 1.35 * 126))
            const g = land.ground(t.x, t.z)
            const cover = clamp((3580 - geo.alt - g.y) / 155, 0, 1)
            const h = (7 + random() * 14) * (0.32 + cover * 0.68)
            const w = h * (0.4 + random() * 0.32)
            if (random() > cover || g.d < g.width + w * 0.44 + 1 || occupied(t.x, t.z, w / 2)) continue
            t.y = g.y + h * 0.42
            const yaw = random() * Math.PI
            const shade = new T.Color().setScalar(0.78 + random() * 0.52)
            for (let a = 0; a < (g.d < 22 ? 2 : 1); a++)
              add(fir, plane, t, w, h, 1, yaw + (a * Math.PI) / 2, shade)
          }
        }
        for (let j = 0; j < (above > 3480 && !reduced ? 3 : 1); j++) {
          const t = road.point(m + random() * 3, side * (5.4 + random() ** 2 * 32))
          const g = land.ground(t.x, t.z)
          const r = Math.min(
            (g.d - g.width - 1) * 0.57,
            0.15 + random() ** 3 * (above > 3500 ? 3.6 : 1.4) + Math.max(0, g.y - p.y) * 0.38,
          )
          if (r < 0.1 || occupied(t.x, t.z, r * 1.4)) continue
          t.y = g.y - 0.33 * r
          add(
            rock,
            stone,
            t,
            r,
            r * (0.57 + random() * 0.55),
            r * 1.33,
            random() * 3,
            0xffffff,
            random() * 0.6,
          )
        }
      }
    }
    const group = new T.Group()
    for (const [mat, { geometry, items }] of batches) {
      const mesh = new T.InstancedMesh(geometry, mat, items.length)
      items.forEach(([matrix, color], i) => {
        mesh.setMatrixAt(i, matrix)
        mesh.setColorAt(i, new T.Color(color))
      })
      mesh.castShadow = true
      mesh.receiveShadow = mat !== fir
      group.add(mesh)
    }
    scene.add(group)
    belts.push({ group, center: road.at(start + 72) })
  }
  return (p) => {
    for (const { group, center } of belts)
      group.visible = (p.x - center.x) ** 2 + (p.z - center.z) ** 2 < (reduced ? 265 : 420) ** 2
  }
}

// Wrap the snow volume around the racer without moving flakes with the car.
function flurries(scene, reduced, random) {
  const cloud = new T.BufferGeometry()
  const points = new T.BufferAttribute(
    Float32Array.from({ length: 3 * (reduced ? 850 : 2400) }, () => random() * 44 - 22),
    3,
  )
  cloud.setAttribute('position', points)
  const snow = new T.Points(
    cloud,
    new T.PointsMaterial({
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      size: 0.047,
      map: canvasTexture(32, 32, (c) => {
        const g = c.createRadialGradient(16, 16, 0, 16, 16, 16)
        g.addColorStop(0, '#fff')
        g.addColorStop(1, '#fff0')
        c.fillStyle = g
        c.fillRect(0, 0, 32, 32)
      }),
    }),
  )
  snow.frustumCulled = false
  scene.add(snow)
  function cycle(v, center) {
    return v - 44 * Math.round((v - center) / 44)
  }
  return (p, dt) => {
    for (let i = 0; i < points.count; i++) {
      points.setXYZ(
        i,
        cycle(points.getX(i) + dt * 1.3, p.x),
        cycle(points.getY(i) - dt * (1.1 + (i % 5) * 0.13), p.y),
        cycle(points.getZ(i) + dt * 0.32, p.z),
      )
    }
    points.needsUpdate = true
  }
}

export async function mountain(scene, road, geo, course, reduced, track, gates) {
  let seed = 46
  function random() {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const [sky, powder, rock, spruce] = await Promise.all(
    ['divide.webp', 'snow_02.jpg', 'gray_rocks.jpg', 'spruce.webp'].map(texture),
  )
  sky.mapping = T.EquirectangularReflectionMapping
  scene.background = scene.environment = sky
  scene.environmentIntensity = 0.54
  scene.backgroundIntensity = 0.93
  scene.fog = new T.FogExp2(0xc2d5ee, reduced ? 0.00115 : 0.00078)
  const sun = new T.DirectionalLight(0xffe5c8, 3.24)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.027
  sun.shadow.bias = -0.00021
  Object.assign(sun.shadow.camera, { left: -36, right: 36, bottom: -36, top: 36, near: 1, far: 195 })
  sun.shadow.camera.updateProjectionMatrix()
  scene.add(sun, sun.target, new T.HemisphereLight(0xc3dfff, 0x9bafce, 1.38))
  const land = earth(road, course, geo)
  const maps = {
    rock,
    spruce,
    powder,
    bank,
    snow: ruts(powder, false, random),
    ice: ruts(powder, true, random),
  }
  const terrain = slopes(scene, land, snowLine(rock, powder), reduced)
  const showRoad = track(scene, road, maps, land.mask)
  gates(scene, road, land.mask)
  signs(scene, road, geo)
  const occupied = pikesBuildings(scene, geo, land)
  const show = roadside(scene, road, geo, land, maps, reduced, random, occupied)
  const snow = flurries(scene, reduced, random)
  return (s, dt = 0) => {
    const p = road.at(s + 13)
    terrain(p)
    showRoad(p)
    show(p)
    snow(p, dt)
    sun.target.position.copy(p)
    sun.position.set(p.x + 56, p.y + 49, p.z + 32)
  }
}
