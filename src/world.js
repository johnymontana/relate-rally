import { terrainColor, coverage, stitch } from './terrain-color.js'
import { addRoadside } from './roadside.js'
import { boundaryPlan } from './geo/safety.js'
import { structuresScene } from './structures.js'
import { materials as roadMaterials } from './materials.js'
import { summitScene } from './summit.js'
import * as T from 'three'
import { earth } from './geo/ground.js'
import { trackRows } from './geo/occupancy.js'
import { texture, canvasTexture, low } from './graphics.js'
import { clamp, wrap, lateralPoint } from './drive.js'

function landscape(scene, road, geo, course, land, maps, reduced) {
  const material = new T.MeshLambertMaterial({ map: maps.ground, vertexColors: true })
  terrainColor(material, course, geo, land.mask.painted, reduced)
  // Blend the parking apron into the terrain mesh without creating
  // coplanar polygons, changing the DEM or adding drivable branches.
  if (land.mask.painted && maps.asphalt) {
    const aerial = material.onBeforeCompile
    material.onBeforeCompile = (shader) => {
      aerial.call(material, shader)
      shader.uniforms.pavement = { value: maps.asphalt }
      // Illustrative bays in the two open strips of the IGN summit apron.
      // Anchor paint to the survey frame, independent of the direction of travel.
      shader.uniforms.lotOrigin = {
        value: new T.Vector2((7.3916 - geo.lon) * geo.sx, (geo.lat - 43.97757) * geo.sz),
      }
      shader.vertexShader =
        'attribute vec2 paved; varying vec2 apron; varying vec2 lot; uniform vec2 lotOrigin;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\napron=paved; lot=(position.xz-lotOrigin)*vec2(1.,-1.);',
        )
      shader.fragmentShader =
        'uniform sampler2D pavement; varying vec2 apron; varying vec2 lot;\n' +
        shader.fragmentShader.replace(
          '#include <color_fragment>',
          `
          #include <color_fragment>
          float distanceToStripe=abs(mod(lot.y+1.3,2.6)-1.3);
          float aa=max(.02, fwidth(lot.y)*.5);
          float paint=1.-smoothstep(.045-aa,.065+aa,distanceToStripe);
          if (apron.x > 0.) {
            diffuseColor.rgb = mix(diffuseColor.rgb,texture2D(pavement,vMapUv).rgb*.75,
              smoothstep(.15,.8,apron.x));
            bool south=lot.y < -18. && lot.y > -49. && abs(lot.x-13.+lot.y*.12)<2.35;
            bool north=lot.y > 32. && lot.y < 60. && abs(lot.x-7.)<2.35;
            if(south || north) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.76,.74,.64),
              paint*smoothstep(.72,1.,apron.y)*.7*(1.-smoothstep(.4,1.3,aa)));
          }
        `,
        )
    }
  }
  // Multi-resolution terrain patches with skirts. Concentrate geometry
  // beside the running surface instead of allocating a dense rectangular DEM.
  const divisions = reduced ? [40, 8, 4, 2] : [48, 12, 6, 3]
  const chunks = new Map(),
    size = 96
  for (let i = 0; i < land.samples.length; i += 14) {
    const p = land.samples[i],
      u = Math.floor(p.x / size),
      v = Math.floor(p.z / size)
    const count = reduced ? 6 : 9
    for (let a = -count; a <= count; a++)
      for (let b = -count; b <= count; b++) {
        const r = Math.max(Math.abs(a), Math.abs(b)),
          x = u + a,
          z = v + b
        const key = x * 100000 + z
        // Adjacent patches must share every coarse edge vertex.
        const res = divisions[r <= 1 ? 0 : r <= 2 ? 1 : r <= 4 ? 2 : 3]
        if (!chunks.has(key) || chunks.get(key).res < res) chunks.set(key, { x, z, res })
      }
  }
  const basis = new T.Color()
  const patches = []
  for (const { x, z, res } of chunks.values()) {
    const geom = new T.PlaneGeometry(size, size, res + 2, res + 2)
    geom.rotateX(-Math.PI / 2)
    const pos = geom.attributes.position,
      uv = geom.attributes.uv
    const color = new Float32Array(pos.count * 3)
    const apron = land.mask.painted && new Float32Array(pos.count * 2)
    const mask = material.userData.aerialBytes && new Float32Array(pos.count * 2)
    for (let k = 0; k < pos.count; k++) {
      const i = (k % (res + 3)) - 1,
        j = Math.floor(k / (res + 3)) - 1
      const px = size * (x + clamp(i / res, 0, 1)),
        pz = size * (z + clamp(j / res, 0, 1))
      const skirt = i < 0 || j < 0 || i > res || j > res
      const { y, d, width } = land.ground(px, pz)
      pos.setXYZ(k, px, y - (skirt ? 9 : 0), pz)
      uv.setXY(k, px / 8, pz / 8 + y / 9)
      const a = clamp((d - width - 1) / 6, 0, 1)
      basis.setRGB(0.68 + 0.06 * a, 0.52 + 0.36 * a, 0.45 + 0.39 * a)
      if (mask) {
        mask[k * 2] = coverage(land, px, pz, d, width, size / res)
        mask[k * 2 + 1] = land.clearing({ x: px, z: pz }) ? 1 : 0
      }
      if (apron) {
        const point = { x: px, z: pz }
        const area = land.mask.material(point)
        if (area) apron[k * 2] = 1
        if (area?.id === 'ign/turini/forecourt' && d > width + 1) apron[k * 2 + 1] = 1
      }
      basis.toArray(color, 3 * k)
    }
    if (mask) geom.setAttribute('terrainMask', new T.BufferAttribute(mask, 2))
    if (apron) geom.setAttribute('paved', new T.BufferAttribute(apron, 2))
    geom.setAttribute('color', new T.BufferAttribute(color, 3))
    geom.computeVertexNormals()
    stitch(geom, res, (dx, dz) => chunks.get((x + dx) * 100000 + z + dz)?.res, land.ground)
    geom.computeBoundingSphere()
    const patch = new T.Mesh(geom, material)
    patch.receiveShadow = true
    scene.add(patch)
    patches.push({ patch, x: (x + 0.5) * size, z: (z + 0.5) * size })
  }
  return (center, range) => {
    for (const { patch, x, z } of patches) {
      patch.visible = (center.x - x) ** 2 + (center.z - z) ** 2 < range ** 2
    }
  }
}

// A low strip of red and white tape marks otherwise invisible limits. Use
// exact gap endpoints and never place a solid obstacle on a mapped opening.
function markLimits(scene, road, winter, strips) {
  const white = new T.Color(0xfff5da), red = new T.Color(0xdf2922), grey = new T.Color(0x535861)
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true })
  const xyz = [], rgb = []
  const h = winter ? 0.62 : 0.32
  function panel(a, b, bottom, top, color) {
    for (const [p, y] of [[a, bottom], [b, bottom], [a, top], [a, top], [b, bottom], [b, top]]) {
      xyz.push(p.x, p.y + y, p.z)
      rgb.push(color.r, color.g, color.b)
    }
  }
  function flush(m) {
    if (!xyz.length) return
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
    const obj = new T.Mesh(geo, material)
    scene.add(obj)
    if (winter) strips.push({ obj, center: road.at(m) })
    xyz.length = rgb.length = 0
  }
  for (const side of [-1, 1]) {
    const at = (m) => road.point(m, side * (road.limitAt(m, side) + 1.08))
    let batch = 0
    for (const { start, end } of road.boundaries.gaps(side)) {
      const count = Math.ceil((end - start) / 1.5)
      let a = at(start)
      for (let i = 1; i <= count; i++) {
        const m = start + (i * (end - start)) / count
        if (winter && m - batch > 192) {
          flush(batch + 96)
          batch = m
        }
        const b = at(m)
        panel(a, b, h, h + 0.09, i % 2 ? red : white)
        if (i % 4 === 0) panel(at(m - 0.06), b, -0.12, h + 0.1, grey)
        a = b
      }
    }
    flush(batch + 96)
  }
}

function track(scene, road, maps, mask) {
  const surfaces = [...new Set(road.surfaceSpans.map(({ surface }) => surface))]
  const paved = surfaces.includes('asphalt')
  // Insert an exact mesh row at each change so the visible surface, lane
  // markings and tire grip agree, even for sections shorter than a mesh step.
  const samples = trackRows(road)
  // A summit vista spans several kilometres. Keep the long winter road
  // in short batches with a shared end row, including exact ice boundaries.
  const strips = []
  if (road.handlingV2) markLimits(scene, road, maps.snow, strips)
  const batch = maps.snow ? 128 : samples.length
  function strip(...args) {
    for (let i = 0; i < samples.length - 1; i += batch)
      buildStrip(samples.slice(i, i + batch + 1), ...args)
  }
  function buildStrip(rows, crossSection, material, repeat, asphaltOnly = false, verge = 0) {
    const deck = Array.isArray(material)
    const xyz = [],
      uv = [],
      colors = [],
      groups = deck ? surfaces.map(() => []) : [[]]
    for (let i = 0; i < rows.length; i++) {
      const p = rows[i]
      const section = crossSection(p)
      const opening =
        verge && mask.painted && mask.apron(lateralPoint(p, verge * ((verge < 0 ? p.left : p.right) + 0.75)))
      const surface = rows[i - 1]?.surface ?? p.surface
      const indices = groups[deck ? surfaces.indexOf(surface) : 0]
      for (let j = 0; j < section.length; j++) {
        const [d, dy, t, c] = section[j]
        const q = lateralPoint(p, d)
        xyz.push(q.x, q.y + dy, q.z)
        uv.push(t, p.m / repeat)
        colors.push(c, c, c)
        if (i && j && !opening && (!asphaltOnly || surface === 'asphalt')) {
          const b = i * section.length + j,
            a = b - section.length
          indices.push(a - 1, a, b, b, b - 1, a - 1)
        }
      }
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    // Batch nonadjacent spans into one draw per surface within the strip.
    if (deck) {
      let offset = 0
      groups.forEach((indices, index) => {
        geo.addGroup(offset, indices.length, index)
        offset += indices.length
      })
    }
    geo.setIndex(deck ? groups.flat() : groups[0])
    geo.computeVertexNormals()
    const obj = new T.Mesh(geo, material)
    obj.receiveShadow = true
    scene.add(obj)
    if (maps.snow) strips.push({ obj, center: rows[Math.floor(rows.length / 2)] })
  }
  const profile = [
    [-1, 0.7],
    [-0.94, 0.94],
    [-0.77, 0.88],
    [-0.62, 0.68],
    [-0.55, 0.75],
    [-0.37, 0.95],
    [-0.28, 0.74],
    [-0.22, 0.69],
    [0, 0.95],
    [0.22, 0.7],
    [0.28, 0.72],
    [0.37, 0.95],
    [0.55, 0.86],
    [0.62, 0.65],
    [0.77, 0.87],
    [0.94, 0.94],
    [1, 0.7],
  ]
  const colors = { asphalt: 0xc5ced7, gravel: 0xe1dbd1, dirt: 0xf4d9be, snow: 0xffffff, ice: 0x89c6e7 }
  const materials = surfaces.map(
    (surface) =>
      new T.MeshStandardMaterial({
        map: maps[surface],
        roughness: surface === 'ice' ? 0.19 : 0.85,
        envMapIntensity: surface === 'ice' ? 1.9 : 1,
        bumpMap: maps[surface],
        bumpScale: roadMaterials[surface].bump,
        color: colors[surface],
        vertexColors: true,
      }),
  )
  strip(
    (p) => profile.map(([offset, c]) => [(offset < 0 ? p.left : p.right) * offset, 0, (offset + 1) * 0.5, c]),
    materials,
    8,
  )
  for (const side of [-1, 1]) {
    if (maps.snow) {
      strip(
        (p) => maps.bank(p, side),
        new T.MeshLambertMaterial({ map: maps.powder, side: T.DoubleSide, vertexColors: true }),
        3,
      )
    }
    if (maps.gravel) strip(
      (p) => {
        const w = side < 0 ? p.left : p.right
        return [
          [w * side, -0.008, 0, 0.9],
          [(w + p.shoulder) * side, -0.06, 0.19, 0.7],
          [(w + p.shoulder + 0.9) * side, -0.19, 0.45, 0.65],
        ]
      },
      new T.MeshLambertMaterial({
        map: maps.gravel,
        side: T.DoubleSide,
        vertexColors: true,
        color: 0xb2a18e,
      }),
      4,
      false,
      side,
    )
    if (paved) {
      strip(
        (p) => {
          const w = side < 0 ? p.left : p.right
          return [
            [side * (w - 0.22) - 0.064, 0.008, 0, 1],
            [side * (w - 0.22) + 0.064, 0.008, 0.1, 1],
          ]
        },
        new T.MeshLambertMaterial({ color: 0xf4efde }),
        4,
        true,
        side,
      )
    }
  }
  if (paved) {
    const dash = canvasTexture(32, 128, (ctx, w, h) => {
      ctx.fillStyle = '#ddd9cf'
      ctx.fillRect(0, 0, w, h * 0.4)
    })
    dash.wrapT = T.RepeatWrapping
    strip(
      () => [
        [-0.054, 0.012, 0, 1],
        [0.054, 0.012, 1, 1],
      ],
      new T.MeshLambertMaterial({ map: dash, alphaTest: 0.6 }),
      8,
      true,
    )
  }
  return (p) => {
    for (const { obj, center } of strips)
      obj.visible = (p.x - center.x) ** 2 + (p.z - center.z) ** 2 < 480 ** 2
  }
}

function signage(text, accent) {
  return canvasTexture(1024, 128, (c, w, h) => {
    c.fillStyle = '#121620'
    c.fillRect(0, 0, w, h)
    c.fillStyle = '#e71726'
    c.fillRect(0, 0, 300, h)
    c.fillRect(w - 300, 0, 300, h)
    c.font = 'italic 900 58px Barlow'
    c.textAlign = 'center'
    c.fillStyle = '#fff'
    c.fillText('RELATE', 150, 84)
    c.fillText('RALLY', w - 150, 84)
    c.font = 'italic 800 102px Barlow Condensed'
    c.fillText(text, w / 2, 98)
    if (accent) {
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          c.fillStyle = (i + j) % 2 ? 'white' : 'black'
          c.fillRect(i * 32, j * 32, 32, 32)
        }
    }
  })
}

// Instanced trackside props are grouped in segments, so out-of-view
// stretches can be skipped entirely, including in the shadow pass.
function scenery(scene, road, land, maps, summit, reduced) {
  let seed = 19465
  const rand = () => {
    seed = (1664525 * seed + 1013904223) >>> 0
    return seed / 4294967296
  }
  const geom = new T.BoxGeometry(),
    rock = new T.IcosahedronGeometry(1, 1)
  const plane = new T.PlaneGeometry(1, 1)
  const grassMat = new T.MeshLambertMaterial({ side: T.DoubleSide })
  const blades = []
  for (let i = 0; i < 32; i++) {
    const x = rand() - 0.5,
      z = rand() - 0.5,
      h = rand() * 0.75 + 0.25
    blades.push(x, 0, z, x + 0.045, 0, z + 0.012, x + (rand() - 0.5) * 0.4, h, z + (rand() - 0.5) * 0.36)
  }
  const grass = new T.BufferGeometry()
  grass.setAttribute('position', new T.Float32BufferAttribute(blades, 3))
  grass.computeVertexNormals()
  const rp = rock.getAttribute('position')
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i),
      z = rp.getZ(i),
      y = rp.getY(i)
    const n = 1 + Math.sin(x * 3 + z * 7 + y * 11) * 0.18
    rp.setXYZ(i, x * n, Math.sign(y) * Math.sqrt(Math.abs(y)) * n, z * n)
  }
  rock.computeVertexNormals()
  const postMat = new T.MeshLambertMaterial()
  const railMat = new T.MeshStandardMaterial({ metalness: 0.52, roughness: 0.38 })
  const treeMat = new T.MeshLambertMaterial({ map: maps.fir, alphaTest: 0.49, side: T.DoubleSide })
  const rockMat = new T.MeshLambertMaterial({ map: maps.rock })
  const banner = new T.MeshLambertMaterial({ map: signage('///', false), side: T.DoubleSide })
  const arrows = new T.MeshLambertMaterial({
    map: canvasTexture(128, 128, (c) => {
      c.fillStyle = 'white'
      c.fillRect(0, 0, 128, 128)
      c.fillStyle = '#101216'
      c.beginPath()
      c.moveTo(12, 0)
      c.lineTo(70, 0)
      c.lineTo(120, 64)
      c.lineTo(70, 128)
      c.lineTo(12, 128)
      c.lineTo(62, 64)
      c.fill()
    }),
    side: T.DoubleSide,
  })
  const scratch = new T.Object3D()
  const objects = road.geography?.infrastructure
  const guards = road.boundaries.guards
  const rollers = objects?.some(o => !o.reason && o.kind === 'pylon') && new T.CylinderGeometry(0.5,0.5,1,12)
  const wheelMat = rollers && new T.MeshLambertMaterial()
  const sections = []
  for (let base = -15; base < road.length + 35; base += 120) {
    const batches = new Map(),
      group = new T.Group()
    function add(mat, shape, x, y, z, w, h, l, yaw = 0, pitch = 0, colour = 0xffffff) {
      const items = batches.get(mat) || []
      scratch.position.set(x, y, z)
      scratch.scale.set(w, h, l)
      scratch.rotation.set(pitch, -yaw, 0, 'YXZ')
      scratch.updateMatrix()
      items.push({ shape, m: scratch.matrix.clone(), colour })
      batches.set(mat, items)
    }
    const end = Math.min(road.length + 35, base + 120)
    if (guards)
      addRoadside(
        objects,
        guards,
        base,
        end,
        road.length,
        land,
        (...args) => add(railMat, geom, ...args),
        (p, side) => add(arrows, plane, p.x, p.y + 1.56, p.z, -side * 1.05, 1.05, 1, p.h + side * 0.36),
        (...args) => add(wheelMat, rollers, ...args),
      )
    for (let m = base; m < end; m += 3) {
      for (let side of [-1, 1]) {
        const w = road.widthAt(m, side)
        const d = road.railAt(m, side)
        const p = road.point(m, d),
          q = road.point(m + 3, road.railAt(m + 3, side))
        if (land.mask.hit(p, 0.14, q)) continue
        const diff = wrap(road.at(m + 11).h - road.at(m - 9).h)
        if (road.boundaries.rail(m, side)) {
          const l = Math.hypot(q.x - p.x, q.z - p.z)
          const h = Math.atan2(q.x - p.x, p.z - q.z)
          const slope = Math.atan2(q.y - p.y, l)
          add(postMat, geom, p.x, p.y + 0.18, p.z, 0.12, 1.04, 0.14, h, 0, 0x656666)
          for (const [dy, height, colour] of [
            [0.51, 0.29, 0xb4babd],
            [0.67, 0.065, 0xe6e7df],
            [0.415, 0.065, 0x858889],
          ]) {
            add(
              railMat,
              geom,
              (q.x + p.x) / 2,
              (q.y + p.y) / 2 + dy,
              (q.z + p.z) / 2,
              0.135,
              height,
              Math.hypot(l, q.y - p.y) + 0.06,
              h,
              slope,
              colour,
            )
          }
          if (m % 12 === 0) add(postMat, geom, p.x, p.y + 0.71, p.z, 0.18, 0.11, 0.06, p.h, 0, 0xff3010)
        }
        if (!guards && m % 15 === 0 && !land.mask.hit(p, 0.53) && Math.abs(diff) > 0.37 && side * diff < 0) {
          add(postMat, geom, p.x, p.y + 0.8, p.z, 0.085, 2.2, 0.085, p.h, 0, 0x909090)
          add(arrows, plane, p.x, p.y + 1.56, p.z, -side * 1.05, 1.05, 1, p.h + side * 0.36)
        } else if (!guards && m % 18 === 0) {
          add(postMat, geom, p.x, p.y + 0.4, p.z, 0.14, 1.15, 0.14, p.h, 0, 0xeae9dc)
          add(postMat, geom, p.x, p.y + 0.89, p.z, 0.15, 0.16, 0.15, p.h, 0, 0xd01a10)
        }
        if (!guards && (m % 180 === 0 || m === 18) && m > 0) {
          const v = road.point(m, side * (w + 1.35))
          if (!land.mask.hit(v, 3.21))
            add(banner, plane, v.x, v.y + 1.13, v.z, 6.4, 0.8, 1, v.h + side * 1.31)
        }
        const tufts = reduced ? 2 : 6
        for (let i = 0; i < tufts; i++) {
          const r = road.point(m + rand() * 3, side * (w + 0.62 + rand() ** 2 * 4.5))
          const g = land.ground(r.x, r.z)
          if (g.d >= g.width + 0.57 && !land.mask.hit(r, 0.92))
            add(
              grassMat,
              grass,
              r.x,
              g.y - 0.06,
              r.z,
              0.9,
              0.14 + rand() * 0.48,
              0.84,
              r.h,
              0,
              rand() < 0.66 ? 0x7a792f : 0xb69750,
            )
        }
        const trees = reduced ? 3 : 5
        for (let i = 0; i < trees; i++) {
          const t = road.point(m + rand() * 3, side * (6.4 + rand() ** 1.6 * 94))
          const g = land.ground(t.x, t.z)
          if (g.d < 6.2) continue
          const height = (7 + rand() * 14) * (g.d < 10 ? 0.8 : 1)
          const width = height * (0.35 + rand() * 0.26),
            yaw = rand() * Math.PI
          if (
            land.clearing(t) ||
            g.d < g.width + width / 2 + 1 ||
            land.mask.hit(t, width / 2 + 1, t, null) ||
            summit?.covered(t, width / 2 + 1)
          )
            continue
          const shade = new T.Color().setScalar(0.48 + rand() * 0.65)
          shade.b *= 1.12
          for (let j = 0; j < (g.d < 22 ? 2 : 1); j++)
            add(treeMat, plane, t.x, g.y + height * 0.42, t.z, width, height, 1, yaw + j * 1.57, 0, shade)
        }
        for (let i = 0; i < 3; i++) {
          const t = road.point(m + rand() * 3, side * (4.8 + rand() * 7))
          const g = land.ground(t.x, t.z)
          if (g.d < 4.8) continue
          const size = clamp((g.y - p.y) * 0.64 + rand() ** 3 * 1.4, 0.14, Math.min(3.2, (g.d - 4.2) * 0.76))
          if (land.mask.hit(t, 1.65 * size)) continue
          add(
            rockMat,
            rock,
            t.x,
            g.y - size * 0.18,
            t.z,
            size * 0.8,
            size * (0.48 + rand() * 0.55),
            size * 1.36,
            t.h,
            rand() * 0.4,
            0xe6ebf4,
          )
        }
      }
    }
    for (const [mat, items] of batches) {
      const obj = new T.InstancedMesh(items[0].shape, mat, items.length)
      items.forEach(({ m, colour }, i) => {
        obj.setMatrixAt(i, m)
        obj.setColorAt(i, new T.Color(colour))
      })
      obj.castShadow = mat !== grassMat
      obj.receiveShadow = mat !== treeMat
      group.add(obj)
    }
    sections.push({ group, base })
    scene.add(group)
  }
  gates(scene, road, land.mask)
  return (s) => {
    for (const { group, base } of sections) group.visible = Math.abs(base + 60 - s) < (reduced ? 300 : 470)
  }
}

function gates(scene, road, mask) {
  for (const [s, label] of [
    [10, 'START'],
    [road.length, 'FINISH'],
  ]) {
    const p = road.at(s)
    const gate = new T.Group()
    const center = road.point(s, (p.right - p.left) / 2)
    gate.position.set(center.x, center.y, center.z)
    gate.rotation.y = -p.h
    for (const side of [-1, 1]) {
      const foot = road.point(s, side * (road.widthAt(s, side) + 0.47))
      if (mask?.hit(foot, 0.38)) continue
      const post = new T.Mesh(
        new T.BoxGeometry(0.48, 5.4, 0.55),
        new T.MeshStandardMaterial({ color: 0x12141b }),
      )
      post.position.set(side * (p.width + 0.47), 2.5 + p.bank * side * p.width, 0)
      post.castShadow = true
      gate.add(post)
      for (let i = 0; i < 3; i++) {
        const mark = new T.Mesh(
          new T.BoxGeometry(0.49, 0.24, 0.56),
          new T.MeshLambertMaterial({ color: 0xf6151c }),
        )
        mark.position.set(post.position.x, 1 + i * 0.4 + p.bank * side * p.width, 0)
        gate.add(mark)
      }
    }
    const sign = new T.Mesh(
      new T.BoxGeometry(p.width * 2 + 1.25, 1.16, 0.58),
      new T.MeshLambertMaterial({ map: signage(label, s > 15) }),
    )
    sign.position.y = 4.82
    sign.castShadow = true
    gate.add(sign)
    scene.add(gate)
    const band = new T.Mesh(
      new T.PlaneGeometry(p.width * 2, 0.3),
      new T.MeshLambertMaterial({ color: 0xf2eee2 }),
    )
    band.rotation.set(-Math.PI / 2 + p.slope, -p.h, 0, 'YXZ')
    band.rotateY(-Math.atan(p.bank))
    band.position.set(center.x, center.y + 0.022, center.z)
    band.receiveShadow = true
    scene.add(band)
  }
}

async function previewTexture(file, signal) {
  const path = '/textures/' + file
  const response = await fetch(globalThis.rallyFiles?.[path] ?? path, { signal })
  if (!response.ok) throw new Error('Missing preview texture')
  const bitmap = await createImageBitmap(await response.blob(), { imageOrientation: 'flipY' })
  if (signal.aborted) {
    bitmap.close()
    signal.throwIfAborted()
  }
  signal.addEventListener('abort', () => bitmap.close(), { once: true })
  const map = new T.Texture(bitmap)
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.needsUpdate = true
  return map
}

export async function world(scene, road, geo, course, previewSignal) {
  const reduced = !!previewSignal || low()
  if (course.id === 'malmo') {
    road.boundaries = boundaryPlan(road, 'malmo')
    const { harbour } = await import('./malmo.js')
    return harbour(scene, road, geo, course.city, reduced, track, gates)
  }
  if (course.id === 'pikes') {
    const { mountain } = await import('./pikes.js')
    return mountain(scene, road, geo, course, reduced, track, gates)
  }
  const uses = (type) => road.surfaceSpans.some(({ surface }) => surface === type)
  const list = [
    'sky.jpg',
    'fir.webp',
    'gray_rocks.jpg',
    'aerial_grass_rock.jpg',
    'forest_ground_04.jpg',
    uses('asphalt') && 'aerial_asphalt_01.jpg',
    uses('dirt') && 'gravel_road.jpg',
  ]
  const [sky, fir, rock, ground, gravel, asphalt, dirt] = await Promise.all(
    list.map((file) => file && (previewSignal ? previewTexture(file, previewSignal) : texture(file))),
  )
  previewSignal?.throwIfAborted()
  const maps = { fir, rock, ground, gravel, asphalt, dirt }
  sky.mapping = T.EquirectangularReflectionMapping
  scene.background = sky
  scene.environment = sky
  scene.environmentIntensity = 0.43
  scene.fog = new T.FogExp2(0xb3c8d3, reduced ? 0.00385 : 0.0027)
  const sun = new T.DirectionalLight(0xffefc8, 3.2)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.normalBias = 0.037
  sun.shadow.bias = -0.00032
  Object.assign(sun.shadow.camera, { left: -35, right: 35, bottom: -35, top: 35, near: 1, far: 185 })
  sun.shadow.camera.updateProjectionMatrix()
  scene.add(sun, sun.target, new T.HemisphereLight(0xd8e8ff, 0x90785f, 1.48))
  const land = earth(road, course, geo)
  road.boundaries = boundaryPlan(road, 'mountain', land)
  const summit = summitScene(scene, road, geo, land, maps)
  const showLand = landscape(scene, road, geo, course, land, maps, reduced)
  track(scene, road, maps, land.mask)
  structuresScene(scene, road, land)
  const show = scenery(scene, road, land, maps, summit, reduced)
  const range = reduced ? 550 : 850
  return (s) => {
    show(s)
    const p = road.at(s + 13)
    showLand(p, range)
    sun.target.position.set(p.x, p.y, p.z)
    sun.position.set(p.x + 39, p.y + 65, p.z - 30)
  }
}