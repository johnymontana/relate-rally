// Add the same fixed geometry to the existing section instance batches.
// The crosshead follows the mapped line. No unmeasured overhead connections.
export function addRoadside(objects, guards, base, end, length, land, box, sign, wheel) {
  for (const f of objects) {
    if (f.reason) continue
    const m = f.locations[0].at * length
    if (m < base || m >= end) continue
    const points = f.points.map(([x, z]) => ({ x, z, y: land.ground(x, z).y }))
    if (points.length > 1) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1],
          b = points[i]
        const run = Math.hypot(b.x - a.x, b.z - a.z)
        const wall = f.kind === 'retaining_wall'
        box(
          (a.x + b.x) / 2,
          (a.y + b.y) / 2 + (wall ? 0.38 : 0.58),
          (a.z + b.z) / 2,
          wall ? 0.45 : 0.14,
          wall ? 2 : 0.32,
          Math.hypot(run, b.y - a.y) + 0.04,
          Math.atan2(b.x - a.x, a.z - b.z),
          Math.atan2(b.y - a.y, run),
          wall ? 0x928778 : 0xaab2b8,
        )
        if (!wall) box(a.x, a.y + 0.32, a.z, 0.14, 1, 0.14, 0, 0, 0x71716f)
      }
      continue
    }
    const [{ x, y, z }] = points,
      h = f.yaw
    const pylon = f.kind === 'pylon'
    const height = pylon ? 8 : 4.8
    box(x, y - 0.2, z, 1.2, 1.6, 1.2, h, 0, 0x928c7a)
    box(x, y + height / 2, z, 0.44, height, 0.44, h, 0, 0x526060)
    box(x, y + 1.15, z, 0.62, 1.55, 0.62, h, 0, 0xe87b2e)
    box(x, y + height, z, 3.05, 0.33, 0.5, h, 0, 0x788183)
    for (const side of [-1, 1]) {
      const px = x + side * Math.cos(h) * 1.21,
        pz = z + side * Math.sin(h) * 1.21
      box(px, y + height - 0.18, pz, 0.18, 0.23, 1.16, h, 0, 0x30393b)
      if (pylon) {
        box(
          (x + px) / 2,
          y + height - 0.62,
          (z + pz) / 2,
          0.16,
          0.18,
          1.62,
          h + Math.PI / 2,
          side * 0.76,
          0x637070,
        )
        for (const d of [-0.36, 0.36])
          wheel?.(
            px + Math.sin(h) * d,
            y + height - 0.38,
            pz - Math.cos(h) * d,
            0.43,
            0.32,
            0.43,
            h + Math.PI / 2,
            Math.PI / 2,
            0xa5a8a7,
          )
      }
    }
    if (pylon) {
      for (const d of [0.82, 1.55]) box(x, y + d, z, 0.65, 0.1, 0.65, h, 0, 0xffe4a5)
      for (let j = 0; j < 14; j++) {
        const d = 0.32
        box(x - d * Math.sin(h), y + 2.18 + j * 0.38, z + d * Math.cos(h), 0.61, 0.06, 0.16, h, 0, 0xaab1b1)
      }
    } else {
      box(x, y + height - 0.52, z, 3.8, 1.5, 4.1, h, 0, 0x8c2b22)
      box(x, y + height + 0.31, z, 4.12, 0.25, 4.48, h, 0, 0xdacfb5)
      box(x, y + height - 0.37, z, 3.87, 0.5, 4.16, h, 0, 0x343b39)
    }
  }
  for (const { a, b, start, side, chevron } of guards) {
    if (start < base || start >= end) continue
    const run = Math.hypot(b.x - a.x, b.z - a.z)
    const heading = Math.atan2(b.x - a.x, a.z - b.z),
      slope = Math.atan2(b.y - a.y, run)
    box(a.x, a.y + 0.21, a.z, 0.12, 1.08, 0.14, heading, 0, 0x666669)
    for (const [dy, height, color] of [
      [0.52, 0.31, 0xaeb6b7],
      [0.67, 0.06, 0xf2f0db],
      [0.44, 0.06, 0x808787],
    ])
      box(
        (a.x + b.x) / 2,
        (a.y + b.y) / 2 + dy,
        (a.z + b.z) / 2,
        0.14,
        height,
        Math.hypot(run, b.y - a.y) + 0.03,
        heading,
        slope,
        color,
      )
    if (chevron) {
      box(a.x, a.y + 0.82, a.z, 0.085, 2.17, 0.085, a.h, 0, 0x939394)
      sign(a, side)
    }
  }
}
