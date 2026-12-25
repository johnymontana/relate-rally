import * as T from 'three'
import { forecourt, blocked, coverSample } from './geo/cover.js'
import { rings, occupied } from './geo/buildings.js'
import { inside } from './geo/roads.js'
import { canvasTexture } from './graphics.js'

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
export function shell(ring, ground, height, holes = [], minHeight = 0, base) {
  const outlines = [ring, ...holes]
  const levels = outlines.flat().map(([x, z]) => ground(x, z).y)
  const floor = base ?? Math.min(...levels),
    top = Math.max(floor + height, Math.max(...levels) + 1)
  const positions = [],
    uv = [],
    indices = []
  // A raised wing shares the parent datum. Step the trim along each
  // grounded edge so an uphill wall does not push all windows uphill.
  for (const outline of outlines) {
    for (let i = 0; i < outline.length; i++) {
      const [x, z] = outline[i],
        [u, v] = outline[(i + 1) % outline.length]
      const bays = Math.max(1, Math.round(Math.hypot(u - x, v - z) / 3.4))
      const at = (j) => [x + ((u - x) * j) / bays, z + ((v - z) * j) / bays]
      for (let j = 0; j < bays; j++) {
        const a = at(j),
          b = at(j + 1)
        const y = ground(...a).y,
          h = ground(...b).y
        const bottom = minHeight > 0 ? floor + minHeight : Math.min(y, h) - 3
        const sill = Math.min(top, minHeight > 0 ? bottom : Math.max(y, h) + 0.15)
        const floors = Math.max(1, Math.round((top - sill) / 3.25))
        const start = positions.length / 3
        for (const level of [bottom, sill, top]) positions.push(a[0], level, a[1], b[0], level, b[1])
        uv.push(0, 0.04, 1, 0.04, 0, 0.04, 1, 0.04, 0, floors, 1, floors)
        for (const k of [start, start + 2]) indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
      }
    }
  }
  const walls = new T.BufferGeometry()
  walls.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  walls.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  walls.setIndex(indices)
  walls.computeVertexNormals()
  const points = (r) => r.map(([x, z]) => new T.Vector2(x, -z))
  const shape = new T.Shape(points(ring))
  shape.holes = holes.map((r) => new T.Path(points(r)))
  const roof = new T.ExtrudeGeometry(shape, { bevelEnabled: false, depth: 0.38 })
  roof.rotateX(-Math.PI / 2)
  roof.translate(0, top - 0.06, 0)
  return { walls, roof, top }
}

function lodge(scene, b, geo, land, material, roofMaterial, pitched, signed) {
  const local = (r) => r.map(([lon, lat]) => [(lon - geo.lon) * geo.sx, (geo.lat - lat) * geo.sz])
  const ring = local(b.ring)
  const group = new T.Group()
  group.name = b.id
  const base = Math.min(...ring.map((p) => land.ground(...p).y))
  let top
  for (const face of b.faces ?? [b]) {
    const [outer, ...holes] = rings(face).map(local)
    const volume = shell(outer, land.ground, face.height ?? b.height, holes, face.minHeight, base)
    group.add(new T.Mesh(volume.walls, material))
    if (pitched) volume.roof.dispose()
    else group.add(new T.Mesh(volume.roof, roofMaterial))
    top = volume.top
  }
  if (pitched) {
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
    cap.position.set((a[0] + c[0]) / 2, top - 0.04, (a[1] + c[1]) / 2)
    group.add(cap)
    if (signed) {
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
  }
  for (const mesh of group.children) mesh.castShadow = mesh.receiveShadow = true
  scene.add(group)
}

// One stable sample per height cell, independent of section order, quality
// or direction. Crown clearance is checked against the nearest road sample.
export function forestTrees(pack, geo, ground) {
  const trees = []
  if (!pack.bounds) return trees
  const [w, s, e, n] = pack.bounds
  const cols = pack.heights?.[0]?.length || Math.ceil(((e - w) * geo.sx) / 4)
  const rows = pack.heights?.length || Math.ceil(((n - s) * geo.sz) / 4)
  if (!Number.isSafeInteger(rows * cols) || rows * cols > 65536 || rows < 1 || cols < 1) return trees
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      // Each candidate owns a stable seed, even when a neighbour is masked.
      let seed = (pack.seed ^ Math.imul(i + 1, 73856093) ^ Math.imul(j + 1, 19349663)) >>> 0
      const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
      const lon = w + ((i + 0.2 + random() * 0.6) * (e - w)) / cols
      const lat = n - ((j + 0.2 + random() * 0.6) * (n - s)) / rows
      const sample = coverSample(pack, lon, lat)
      if (sample.kind !== 'forest' && (pack.heights?.length || sample.kind !== 'unknown' || random() > 0.24))
        continue
      const h = sample.h ?? 8 + random() * 10
      const x = (lon - geo.lon) * geo.sx,
        z = (geo.lat - lat) * geo.sz
      const g = ground(x, z)
      const width = Math.min(h * 0.46, 9)
      const margin = width / 2 + 1
      if (g.d < g.width + margin || blocked(pack, lon, lat, margin)) continue
      trees.push({ x, z, y: g.y, h, width, yaw: random() * Math.PI, estimated: sample.h == null })
    }
  }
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
      const pitched =
        b.id === 'BATIMENT0000000328055978' && !b.faces && !b.holes?.length && b.ring.length === 4
      const signed =
        pitched &&
        pack.landmarks.some((p) => p.id === b.id && p.place === 'fd126244-8822-4d46-a871-2fe7c182c9e8')
      lodge(scene, b, geo, land, pitched ? facade(true) : wall, roof, pitched, signed)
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
    covered: (p, margin = 6) => {
      const [x, y] = coords(p)
      if (pack.bounds) {
        const [w, s, e, n] = pack.bounds
        if (x >= w && x <= e && y >= s && y <= n) return true
      }
      return blocked(pack, x, y, margin)
    },
  }
}
