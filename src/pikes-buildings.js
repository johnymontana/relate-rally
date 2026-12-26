import * as T from 'three'
import { canvasTexture } from './graphics.js'

// OpenStreetMap contributors, ODbL. Ways 243875445, 449246543 and 1449907781.
// Order each footprint so that the walls read left to right from outdoors.
// Rooflines, glazing and details are interpretations for the winter event.
const cafe = [
  [-105.0730628, 38.8756639],
  [-105.0730978, 38.8755299],
  [-105.0728798, 38.8754954],
  [-105.0728448, 38.8756294],
]
const summit = [
  [-105.0429336, 38.8399869],
  [-105.0433301, 38.8399019],
  [-105.0433238, 38.8398798],
  [-105.0432954, 38.8397801],
  [-105.0432788, 38.8397216],
  [-105.043264, 38.8396272],
  [-105.043056, 38.8396582],
  [-105.0430509, 38.8396275],
  [-105.042938, 38.8396256],
  [-105.0429365, 38.8396516],
  [-105.0427601, 38.8396966],
  [-105.0427316, 38.8397005],
  [-105.0427194, 38.8396835],
  [-105.0425324, 38.8398095],
  [-105.0425797, 38.8398481],
  [-105.0425489, 38.8398701],
  [-105.0425047, 38.8399081],
  [-105.042449, 38.8399823],
  [-105.0424627, 38.8399908],
  [-105.0424819, 38.8400026],
  [-105.0425131, 38.8399804],
  [-105.0426878, 38.8400658],
  [-105.0427853, 38.8400544],
  [-105.0428306, 38.8400254],
  [-105.0429061, 38.8399713],
]
const shop = [summit[2], [-105.0435883, 38.8398389], [-105.0435635, 38.8397383], summit[3]]

const snow = 0xe2f1ff,
  iron = 0x33393d,
  timber = 0x57382a,
  pine = 0x235044
const tiles = {
  plain: [950, 944, 30, 30],
  stone: [2, 2, 508, 508],
  boards: [514, 2, 508, 508],
  glass: [2, 514, 252, 508],
  glen: [264, 520, 752, 128],
  peak: [264, 664, 752, 128],
  gift: [264, 808, 752, 112],
  lit: [274, 937, 480, 78],
}

// One shared atlas and one indexed batch per stop, culled independently.
function finishes() {
  const map = canvasTexture(1024, 1024, (c) => {
    function rect(color, ...bounds) {
      c.fillStyle = color
      c.fillRect(...bounds)
    }
    rect('#fff', 0, 0, 1024, 1024)
    rect('#584c47', 0, 0, 512, 512)
    const granite = ['#a38770', '#baa28b', '#b79b86', '#897871', '#ab9585', '#8c7769', '#d0b59e']
    for (let row = 0; row < 24; row++) {
      const y = (row * 512) / 24
      for (let x = (-row * 31) % 68; x < 512;) {
        const i = (x * x + row * 29) % 7,
          w = 34 + i * 9
        rect(granite[i], x, y, w - 2, 19.5)
        rect('#ffffff44', x, y, w - 2, 1.8)
        rect('#33190340', x, y + 17, w - 2, 2)
        x += w
      }
    }
    rect('#77482f', 512, 0, 512, 512)
    for (let y = 0; y < 512; y += 32) {
      rect('#422517', 512, y, 512, 4)
      rect('#fff6d542', 512, y + 5, 512, 3)
      for (let i = 0; i < 6; i++) rect('#3a1e162a', 512 + ((y * i * 13) % 440), y + 8 + 3 * i, 115, 1)
    }
    const glass = c.createLinearGradient(0, 512, 4, 1024)
    for (const [at, color] of [
      [0, '#7697b7'],
      [0.37, '#b6c6d0'],
      [0.47, '#526579'],
      [1, '#353b42'],
    ])
      glass.addColorStop(at, color)
    rect(glass, 0, 512, 256, 512)
    rect('#20313e66', 0, 512, 256, 45)
    rect('#f2c287', 19, 595, 167, 7)
    const glow = c.createLinearGradient(0, 930, 0, 1024)
    glow.addColorStop(0, '#62564e')
    glow.addColorStop(0.24, '#fcd697')
    glow.addColorStop(1, '#985436')
    rect(glow, 265, 931, 510, 93)
    for (const [name, text, color] of [
      ['glen', 'GLEN COVE', '#153b32'],
      ['peak', 'PIKES PEAK  •  SUMMIT VISITOR CENTER', '#413c38'],
      ['gift', 'PIKES PEAK', '#413c38'],
    ]) {
      const [x, y, w, h] = tiles[name]
      rect(color, x - 4, y - 4, w + 8, h + 8)
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      c.font = '700 88px Barlow, sans-serif'
      c.fillStyle = '#fff4d8'
      c.fillText(text, x + w / 2, y + h / 2, w - 50)
    }
  })
  map.anisotropy = 4
  return new T.MeshLambertMaterial({ map, vertexColors: true, side: T.DoubleSide })
}

function batch(scene, material, name) {
  const positions = [],
    colors = [],
    uv = [],
    indices = []
  const tint = new T.Color()
  function face(points, finish) {
    const base = positions.length / 3
    const [x, y, w, h] = tiles[finish] ?? tiles.plain
    tint.set(tiles[finish] ? 0xffffff : finish)
    points.forEach((p, i) => {
      positions.push(...p)
      colors.push(tint.r, tint.g, tint.b)
      uv.push((x + (i === 1 || i === 2 ? w : 0)) / 1024, 1 - (y + (i < 2 ? h : 0)) / 1024)
    })
    indices.push(base, base + 1, base + 2)
    if (points.length === 4) indices.push(base, base + 2, base + 3)
  }
  function finish() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
    geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
    geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const mesh = new T.Mesh(geometry, material)
    mesh.name = name
    mesh.receiveShadow = mesh.castShadow = true
    scene.add(mesh)
  }
  return { face, finish }
}

// Local coordinates run along the wall, up from the floor and out toward
// the viewer. Foundations extend below the lowest surveyed corner.
function wall(face, [x, z], [ex, ez], floor) {
  const width = Math.hypot(ex - x, ez - z)
  const u = (ex - x) / width,
    v = (ez - z) / width
  const point = (a, y, d) => [x + u * a - v * d, floor + y, z + v * a + u * d]
  function block(finish, a, y, w, h, d = 0, depth = 0) {
    const panel = (r) => [point(a, y, r), point(a + w, y, r), point(a + w, y + h, r), point(a, y + h, r)]
    const front = panel(d)
    face(front, finish)
    if (depth) {
      const rear = panel(d - depth)
      face(rear, finish)
      for (let i = 0; i < 4; i++) {
        const j = (i + 1) % 4
        face([front[i], rear[i], rear[j], front[j]], finish)
      }
    }
  }
  function windows(a, y, w, h) {
    const count = Math.max(1, Math.round(w / 1.35))
    block(iron, a - 0.09, y - 0.12, w + 0.18, h + 0.24, 0.1, 0.12)
    for (let i = 0; i < count; i++) {
      const b = a + (i * w) / count
      block('glass', b, y, w / count, h, 0.12)
      if ((i + Math.round(a)) % 4) block('lit', b, y + h * 0.74, w / count, h * 0.26, 0.13)
      block(iron, b, y, 0.075, h, 0.19, 0.1)
    }
    block(iron, a, y + h * 0.72, w, 0.068, 0.17, 0.08)
    block(snow, a - 0.1, y - 0.08, w + 0.2, 0.075, 0.29, 0.25)
  }
  return { width, point, block, windows }
}

function lodge({ face }, ring, floor) {
  const front = wall(face, ring[0], ring[1], floor)
  const depth = Math.hypot(ring[0][0] - ring[3][0], ring[0][1] - ring[3][1])
  const { width: w, point: p, block } = front
  ring.forEach((a, i) => {
    const side = wall(face, a, ring[(i + 1) % 4], floor)
    for (let j = 0; j < 4; j++) {
      const x = (j * side.width) / 4
      side.block('stone', x, -4, side.width / 4, 5)
      side.block('boards', x, 1, side.width / 4, 3.5)
      if (i) side.windows(x + 0.54, 1.15, side.width / 4 - 1.08, 2.02)
    }
    side.block(timber, 0, 4.18, side.width, 0.34, 0.14, 0.2)
  })
  // Stained gables, trusses, metal eaves and two sloping snow faces.
  for (const d of [0, -depth]) face([p(0, 4.5, d), p(w, 4.5, d), p(w / 2, 8, d)], timber)
  for (const x of [-1, w + 1]) {
    const roof = (h) => [
      p(x, h + 4, -depth - 1),
      p(w / 2, h + 8, -depth - 1),
      p(w / 2, h + 8, 1.3),
      p(x, h + 4, 1.3),
    ]
    const top = roof(0.26),
      underside = roof(-0.15)
    face(top, snow)
    face(underside, pine)
    for (let j = 0; j < 4; j++) {
      const k = (j + 1) % 4
      face([top[j], top[k], underside[k], underside[j]], pine)
    }
  }
  for (let i = -3; i <= 3; i++)
    block(timber, w / 2 + i * 1.94 - 0.13, 4.5, 0.26, 3.5 - Math.abs(i) * 0.9, 0.33, 0.36)
  block(pine, w / 2 - 3.7, 4.72, 7.4, 1.24, 0.46, 0.18)
  block('glen', w / 2 - 3.7, 4.72, 7.4, 1.24, 0.47)
  front.windows(0.8, 1.08, 4.4, 2.03)
  front.windows(w - 5.2, 1.08, 4.4, 2.03)
  front.windows(w / 2 - 1.38, 0.16, 2.76, 2.94)
  // Covered porch, stone piers and the flue on the north roof slope.
  block('stone', -0.28, -2, w + 0.56, 2.1, 2.7, 2.78)
  for (let j = 0; j < 3; j++) block(iron, w / 2 - 2, -0.1 - j * 0.18, 4, 0.22, 3 + j * 0.36, 0.54)
  block(pine, -0.47, 3.47, w + 0.94, 0.33, 2.95, 3)
  block(snow, -0.47, 3.8, w + 0.94, 0.2, 2.95, 3)
  for (const x of [0.4, w * 0.35, w * 0.65, w - 0.4]) {
    block('stone', x - 0.38, 0.1, 0.76, 1.35, 2.55, 0.76)
    block(timber, x - 0.18, 1.45, 0.36, 2.02, 2.37, 0.36)
    block(timber, x - 0.52, 3.22, 1.04, 0.25, 2.61, 0.85)
  }
  // The climb approaches along the north wall before passing the porch.
  const north = wall(face, ring[3], ring[0], floor)
  north.block(pine, depth / 2 - 4.3, 3.21, 8.6, 1.08, 0.55, 0.6)
  north.block('glen', depth / 2 - 4.2, 3.21, 8.4, 1.08, 0.56)
  north.block(snow, depth / 2 - 4.4, 4.29, 8.8, 0.1, 0.64, 0.7)
  block('stone', 1.8, 4.8, 1.35, 3.4, -5, 1.5)
  block(iron, 1.68, 8.2, 1.59, 0.19, -4.9, 1.7)
  block(snow, 1.68, 8.39, 1.59, 0.12, -4.9, 1.7)
}

function visitorCenter({ face }, ring, floor, annex = false) {
  const height = annex ? 4.2 : 6.8
  const outline = ring.map(([x, z]) => new T.Vector2(x, z))
  for (const triangle of T.ShapeUtils.triangulateShape(outline, []))
    face(
      triangle.map((i) => [ring[i][0], floor + height, ring[i][1]]),
      snow,
    )
  ring.forEach((a, i) => {
    // The shop shares this wall with the main building.
    if (annex && i === 3) return
    const { width: w, block, windows } = wall(face, a, ring[(i + 1) % ring.length], floor)
    const bays = Math.ceil(w / 5)
    for (let j = 0; j < bays; j++) {
      const x = (w * j) / bays
      for (let y = height - 5; y > -18; y -= 5) block('stone', x, y, w / bays, 5)
    }
    block(iron, 0, height - 0.62, w, 0.4, 0.35, 0.39)
    block(snow, 0, height - 0.22, w, 0.22, 0.35, 0.39)
    if (w < 4) return
    windows(0.6, 0.5, w - 1.2, height - 1.85)
    for (let j = 0; j <= bays; j++)
      block('stone', 0.25 + ((w - 0.95) * j) / bays, 0.1, 0.45, height - 0.71, 0.47, 0.51)
    if (i === 0 && !annex) {
      block(iron, 1.6, 4.48, w - 3.2, 0.38, 2.7, 2.75)
      block(snow, 1.6, 4.86, w - 3.2, 0.22, 2.7, 2.75)
      block('peak', w / 2 - 10, 5.14, 20, 0.99, 0.6)
      for (let j = 0; j < 6; j++) block(iron, 2.3 + ((w - 4.8) * j) / 5, -2, 0.2, 6.5, 2.47, 0.2)
    }
    if (annex && i === 1) {
      block(iron, -0.1, 3, w + 0.2, 0.98, 0.64, 0.75)
      block('gift', w / 2 - 3.85, 3.02, 7.7, 0.94, 0.66)
      block(snow, -0.2, 3.98, w + 0.4, 0.22, 0.74, 0.85)
    }
    if (annex && i < 3) {
      // Observation railing around the flat-roofed western terrace.
      block(iron, 0, height + 0.96, w, 0.08, 0.12, 0.08)
      block(iron, 0, height + 0.43, w, 0.04, 0.12, 0.08)
      for (let j = 0; j < w; j += 1.32) block(iron, j, height, 0.06, 1, 0.12, 0.08)
    }
  })
}

export function pikesBuildings(scene, geo, land) {
  const material = finishes()
  const clearings = []
  function site(footprint) {
    const ring = footprint.map(([lon, lat]) => [(lon - geo.lon) * geo.sx, (geo.lat - lat) * geo.sz])
    const bounds = new T.Box2().setFromPoints(ring.map(([x, z]) => new T.Vector2(x, z)))
    const centre = bounds.getCenter(new T.Vector2())
    const floor = land.ground(centre.x, centre.y).y + 0.35
    // Keep the forecourt clear back to the roadside at Glen Cove.
    clearings.push(bounds.expandByScalar(footprint === cafe ? 23 : 8))
    return { ring, floor }
  }
  const cove = site(cafe),
    main = site(summit),
    gift = site(shop)
  const inn = batch(scene, material, 'Glen Cove')
  lodge(inn, cove.ring, cove.floor)
  inn.finish()
  const peak = batch(scene, material, 'Pikes Peak Summit Visitor Center')
  visitorCenter(peak, main.ring, main.floor)
  visitorCenter(peak, gift.ring, main.floor, true)
  peak.finish()
  const point = new T.Vector2()
  return (x, z, radius = 0) => {
    point.set(x, z)
    return clearings.some((bounds) => bounds.distanceToPoint(point) <= radius)
  }
}
