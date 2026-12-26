import * as T from 'three'

// The existing fixed-step lateral limit already includes a body allowance.
// Build the inside face from that same limit, even on a legacy shoulder.
export function structureFrame(road, m) {
  const s = road.crossAt(m)
  const edge = (side) => side * ((side < 0 ? s.left : s.right) + s.wall + 1.14)
  return { m, left: edge(-1), right: edge(1) }
}

// Cross sections are symmetric in distance. Adjacent strips share stations
// and the same envelope at both detail levels. No scenery colliders.
export function structuresScene(scene, road, land) {
  const xyz = [],
    rgb = []
  function quad(a, b, c, d, tint) {
    const color = new T.Color(tint)
    for (const p of [a, b, c, a, c, d]) {
      xyz.push(p.x, p.y, p.z)
      rgb.push(color.r, color.g, color.b)
    }
  }
  for (const { start, end, kind } of road.geography?.structures ?? []) {
    if (kind !== 'bridge' && kind !== 'tunnel') continue
    const n = Math.ceil((end - start) / 1.15)
    const frames = Array.from({ length: n + 1 }, (_, i) =>
      structureFrame(road, start + (i * (end - start)) / n),
    )
    const at = (row, d, h) => {
      const p = road.point(row.m, d)
      return { x: p.x, y: p.y + h, z: p.z }
    }
    const strip = (a, b, c, d, color) => quad(a, b, d, c, color)
    const stone = 0x8c887b,
      trim = 0xc8c0a7
    for (let i = 1; i <= n; i++) {
      const a = frames[i - 1],
        b = frames[i]
      const band = (f, g, color) => strip(f(a), g(a), f(b), g(b), color)
      const sidePoint = (side, dx, dy) => (r) => at(r, (side < 0 ? r.left : r.right) + side * dx, dy)
      if (kind === 'bridge') {
        band(sidePoint(-1, 0.45, -0.85), sidePoint(1, 0.45, -0.85), 0x686559)
        band(sidePoint(-1, 0.45, -0.16), sidePoint(1, 0.45, -0.16), stone)
      }
      for (const side of [-1, 1]) {
        const p = (x, h) => sidePoint(side, x, h)
        if (kind === 'bridge') {
          band(p(0, -0.2), p(0, 0.76), stone)
          band(p(0, 0.76), p(0, 0.9), trim)
          band(p(0, 0.9), p(0.45, 0.9), trim)
          band(p(0.45, 0.9), p(0.45, -0.85), stone)
          for (const r of [a, b])
            if (r === frames[0] || r === frames[n])
              quad(p(0, -0.2)(r), p(0, 0.9)(r), p(0.45, 0.9)(r), p(0.45, -0.2)(r), stone)
          continue
        }
        // Conservative game opening. No surveyed height is implied.
        const portal = i === 1 || i === n
        band(p(0, -0.28), p(0, 0.68), 0x777674)
        band(p(0, 0.68), p(0, 0.81), trim)
        const rib = Math.min(i, n + 1 - i) % 7 === 0
        const lining = portal ? stone : rib ? 0x74736f : 0x555454
        band(p(0, 0.81), p(0, 1.22), lining)
        band(p(0, 1.22), p(0, 1.36), rib ? 0xffcc62 : lining)
        band(p(0, 1.36), p(0, 4.8), lining)
        band(p(0, 4.8), p(-1, 6.25), rib ? 0x676663 : 0x434141)
        band(p(-1, 6.25), (r) => at(r, 0, 6.7), 0x383736)
        band(p(0.8, -0.4), p(0.8, 7.3), stone)
        band(p(0.8, 7.3), (r) => at(r, 0, 7.3), 0x6a675d)
        for (const r of [a, b])
          if (r === frames[0] || r === frames[n]) {
            const path = [p(0, -0.3)(r), p(0, 4.8)(r), p(-1, 6.25)(r), at(r, 0, 6.7)]
            const rim = [p(0.8, -0.3)(r), p(0.8, 5.2)(r), p(0.8, 7.3)(r), at(r, 0, 7.3)]
            for (let j = 1; j < path.length; j++) strip(path[j - 1], path[j], rim[j - 1], rim[j], trim)
          }
      }
    }
    if (kind === 'bridge') {
      // End abutments only, never fill the span or block the lower road.
      for (const i of [0, n]) {
        const a = frames[i],
          b = frames[i === 0 ? 1 : n - 1]
        const corner = (r, d) => {
          const p = at(r, d, -0.17)
          const floor = land.ground(p.x, p.z).y
          return [p, { ...p, y: Math.min(p.y - 0.75, floor - 0.25) }]
        }
        const corners = [
          corner(a, a.left - 0.45),
          corner(a, a.right + 0.45),
          corner(b, b.right + 0.45),
          corner(b, b.left - 0.45),
        ]
        for (let j = 0; j < 4; j++) strip(...corners[j], ...corners[(j + 1) % 4], stone)
      }
    }
  }
  if (!xyz.length) return
  const geom = new T.BufferGeometry()
  geom.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geom.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geom.computeVertexNormals()
  const mesh = new T.Mesh(geom, new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }))
  mesh.receiveShadow = mesh.castShadow = true
  scene.add(mesh)
  return mesh
}
