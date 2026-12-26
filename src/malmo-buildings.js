import * as T from 'three'
import { canvasTexture } from './graphics.js'

// Four storeys per repeat. The glass mask keeps highlights off the brickwork.
function facade(style, random, reduced) {
  const glass = style === 'glass'
  const classic = style === 'stone'
  const w = reduced ? 512 : 1024
  const mask = document.createElement('canvas')
  mask.width = mask.height = w
  const m = mask.getContext('2d')
  m.scale(w / 1024, w / 1024)
  m.fillStyle = 'white'
  m.fillRect(0, 0, 1024, 1024)
  const map = canvasTexture(w, w, (c) => {
    c.scale(w / 1024, w / 1024)
    function rect(color, x, y, width, height) {
      c.fillStyle = color
      c.fillRect(x, y, width, height)
    }
    const base = { glass: '#506475', brick: '#c59476', stone: '#d6c6ad', stucco: '#dedbd2' }
    rect(base[style], 0, 0, 1024, 1024)
    if (style === 'brick') {
      for (let row = 0; row < 128; row++)
        for (let x = (row % 2) * -12; x < 1024; x += 24)
          rect('rgba(85,35,24,' + (random() * 0.4 + 0.18) + ')', x, row * 8, 23, 7)
    }
    // Recesses, sills, split panes, interiors, roller blinds and mullions.
    for (let y = 0; y < 1024; y += 256) {
      if (classic) for (let j = 0; j < 8; j++) rect('#51382242', 0, y + j * 32, 1024, 2)
      if (glass || classic) {
        rect('#0004', 0, y, 1024, 10)
        rect('#fff7', 0, y, 1024, 3)
      }
      const step = glass ? 128 : 256
      for (let col = 0; col < 1024; col += step) {
        const x = col + (glass ? 3 : 58),
          top = y + (glass ? 10 : 38),
          width = step - 2 * (x - col)
        const height = glass ? 220 : 172
        if (classic) rect('#f3e6cb', x - 12, top - 12, width + 24, height + 24)
        rect('#111921', x - 2, top - 1, width + 4, height + 4)
        const grad = c.createLinearGradient(x, top, x + 12, top + height)
        grad.addColorStop(0, random() > 0.5 ? '#748d9b' : '#4d6674')
        grad.addColorStop(0.42, '#425767')
        grad.addColorStop(0.44 + random() * 0.4, '#253743')
        grad.addColorStop(1, '#162129')
        rect(grad, x + 6, top + 9, width - 10, height - 13)
        m.fillStyle = '#383838'
        m.fillRect(x + 6, top + 9, width - 10, height - 13)
        if (random() < 0.49) {
          const size = 10 + random() * height * 0.65
          rect(random() > 0.4 ? '#c7c6bb91' : '#929b9c77', x + 6, top + 9, width - 10, size)
          for (let j = 0; j < size; j += 5) rect('#232d3530', x + 6, top + 9 + j, width - 10, 1)
        }
        if (random() < 0.21) rect('#fbe0b8b0', x + 20, top + 33, 65, 3)
        const trim = classic ? '#ebdfcb' : glass ? '#212832' : '#a6a5a0'
        if (!glass) {
          rect(trim, x + width / 2 - 3, top, 6, height)
          rect(trim, x, top + 48, width, 5)
          rect('#17130f70', x - 6, top + height + 6, width + 16, 10)
          rect('#ede4ce', x - 8, top + height, width + 16, 6)
        } else {
          rect('#eeeeee77', col, y, 2, 256)
          rect(trim, x, top + height - 6, width, 6)
        }
      }
    }
  })
  const roughnessMap = new T.CanvasTexture(mask)
  for (const t of [map, roughnessMap]) {
    t.anisotropy = reduced ? 2 : 8
    t.wrapS = t.wrapT = T.RepeatWrapping
  }
  return new T.MeshStandardMaterial({ map, roughnessMap, vertexColors: true, side: T.DoubleSide })
}

// Walls share one batch per finish, including across non-adjacent blocks.
export function blocks(scene, buildings, box, random, reduced) {
  const batches = new Map()
  const trims = [0xb3afa4, 0xe9e6e0, 0x777370, 0xf1eaeb, 0xc6c3b9]
  for (const b of buildings) {
    if (b.model || b.name === 'Stapelbädden') continue
    const office = ['commercial', 'office', 'university', 'parking'].includes(b.kind)
    const small = ['house', 'gatehouse', 'shed', 'service', 'garage', 'kiosk', 'train_station'].includes(
      b.kind,
    )
    const id = Number(b.id.replace(/^r/, ''))
    const floors =
      b.levels ||
      (b.name === 'Niagara' ? 10 : small ? 1 : b.height ? Math.round(b.height / 3.5) : 3 + (id % 4))
    const height = b.height || floors * (office ? 3.9 : 3.25) + 0.8
    const style = office ? 'glass' : ['brick', 'stone', 'stucco'][id % 3]
    if (!batches.has(style)) batches.set(style, { positions: [], uv: [], colors: [], indices: [] })
    const { positions, uv, colors, indices } = batches.get(style)
    const color = new T.Color(office ? [0xe4edf2, 0xc8c1bc, 0xbac9c6][id % 3] : trims[id % trims.length])
    const rings = [b.ring, ...b.holes]
    const detail = b.near < (reduced ? 35 : 70)
    for (const ring of rings)
      for (let i = 0; i < ring.length; i++) {
        const [x, z] = ring[i],
          [a, d] = ring[(i + 1) % ring.length]
        const length = Math.hypot(a - x, d - z)
        const width = Math.max(0.25, Math.round(length / (office ? 2 : 3.7)) / 4)
        const start = positions.length / 3
        positions.push(x, 0, z, a, 0, d, a, height, d, x, height, z)
        uv.push(0, 0, width, 0, width, floors / 4, 0, floors / 4)
        for (const light of [0.48, 0.48, 1, 1]) colors.push(color.r * light, color.g * light, color.b * light)
        indices.push(start, start + 1, start + 2, start, start + 2, start + 3)
        if (!detail || length < 1) continue
        const yaw = -Math.atan2(d - z, a - x)
        const trim = (y, h, w, c) => box((x + a) / 2, y, (z + d) / 2, length + 0.1, h, w, yaw, c)
        trim(0.37, 0.74, 0.44, 0x585658)
        trim(height, 0.38, 0.58, office ? 0x3c464a : 0x64615b)
        if (!office) trim(height / floors, 0.22, 0.46, 0xa3a09b)
        if (length > 7 && b.near < 32 && floors > 2) {
          const gap = length / Math.ceil(length / 14)
          for (let m = gap * 0.5; m < length; m += gap) {
            const px = x + ((a - x) * m) / length,
              pz = z + ((d - z) * m) / length
            box(px, 1.49, pz, 3, 2.98, 0.48, yaw, 0x1a2a31)
            box(px, 1.43, pz, 0.07, 2.85, 0.55, yaw, 0xa8adb0)
            box(px, 3.06, pz, 4, 0.18, 2.9, yaw, office ? 0x414449 : 0x61413a)
          }
        }
        if (!reduced && b.kind === 'apartments' && length > 9) {
          for (let y = height / floors; y < height - 2; y += height / floors) {
            for (let m = 4; m < length - 1.6; m += 7.8) {
              const px = x + ((a - x) * m) / length,
                pz = z + ((d - z) * m) / length
              box(px, y, pz, 3, 0.18, 2.65, yaw, 0xb4b1a5)
              box(px, y + 0.98, pz, 3, 0.06, 2.65, yaw, 0x303938)
              for (let u = -1.4; u <= 1.41; u += 0.4)
                box(px + u * Math.cos(yaw), y + 0.5, pz - u * Math.sin(yaw), 0.04, 1, 2.64, yaw, 0x3c4546)
            }
          }
        }
        if (!reduced && length > 8 && office) {
          for (let j = 0; j < length; j += length / (width * 2))
            box(
              x + ((a - x) * j) / length,
              height / 2,
              z + ((d - z) * j) / length,
              0.14,
              height,
              0.26,
              yaw,
              0x728183,
            )
        }
      }
    const start = positions.length / 3
    for (const ring of rings)
      for (const [x, z] of ring) {
        positions.push(x, height, z)
        uv.push(0, 0)
        colors.push(0.13, 0.13, 0.13)
      }
    const [outer, ...holes] = rings.map((r) => r.map((p) => new T.Vector2(...p)))
    for (const face of T.ShapeUtils.triangulateShape(outer, holes))
      indices.push(...face.map((i) => i + start))
  }
  for (const [style, { positions, colors, uv, indices }] of batches) {
    const g = new T.BufferGeometry()
    for (const [k, data, size] of [
      ['position', positions, 3],
      ['color', colors, 3],
      ['uv', uv, 2],
    ])
      g.setAttribute(k, new T.Float32BufferAttribute(data, size))
    g.setIndex(indices)
    g.computeVertexNormals()
    const mesh = new T.Mesh(g, facade(style, random, reduced))
    mesh.receiveShadow = mesh.castShadow = true
    scene.add(mesh)
  }
}
