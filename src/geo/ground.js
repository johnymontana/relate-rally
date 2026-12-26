import { blend, clamp } from '../drive.js'
import { sampleHeight } from './terrain.js'
import { occupancy, deckSpans } from './occupancy.js'

// Road cuts affect only the rendered embankment. Preserve both the DEM and
// the level below any confirmed deck, including another leg of the stage.
export function earth(road, course, geo) {
  const { sx, sz, lon, lat, alt } = geo
  const mask = occupancy(road, geo)
  const cells = new Map(),
    key = (i, j) => i * 100000 + j
  const samples = []
  const decks = deckSpans(road)
  const ceilings = new Map()
  // Use intervals symmetric about the midpoint so reversal doesn't move cuts.
  const count = Math.ceil(road.length / 2.25)
  for (let n = -18; n <= count + 18; n++) {
    const m = (n * road.length) / count
    const p = road.at(m)
    samples.push(p)
    const deck = decks.some((c) => m >= c.start && m <= c.end)
    if (deck && !road.geography.structures?.some((s) => s.kind === 'bridge' && m >= s.start && m <= s.end))
      continue
    // The longest diagonal on a reduced terrain cell is 3.4 m. Limit
    // the neighbouring vertices too so steep slopes cannot cut the lining.
    const tunnel = road.geography?.structures?.some(
      (s) => s.kind === 'tunnel' && m >= s.start - 5 && m <= s.end + 5,
    )
    const target = deck || tunnel ? ceilings : cells
    const i = Math.floor(p.x / 24),
      j = Math.floor(p.z / 24)
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++) {
        const k = key(a, b)
        if (!target.has(k)) target.set(k, [])
        target.get(k).push(p)
      }
  }
  function ground(x, z) {
    const raw = sampleHeight(course.terrain, lon + x / sx, lat - z / sz) - alt
    const cell = key(Math.floor(x / 24), Math.floor(z / 24))
    const bucket = cells.get(cell)
    let cap = Infinity
    for (const q of ceilings.get(cell) ?? []) {
      const dx = x - q.x,
        dz = z - q.z
      const along = dx * Math.sin(q.h) - dz * Math.cos(q.h)
      const off = dx * Math.cos(q.h) + dz * Math.sin(q.h)
      if (Math.abs(along) <= 2.7 && Math.abs(off) < (off < 0 ? q.left : q.right) + q.shoulder + 3.5)
        cap = Math.min(cap, q.y + Math.tan(q.slope) * along + q.bank * off - 0.26)
    }
    // Keep lower terrain intact and avoid stretching an approach over a stream.
    // A lower road, if present, still needs its own grading below the deck.
    if (
      cap < Infinity &&
      !bucket?.some(
        (p) => p.y < cap - 1 && (p.x - x) ** 2 + (p.z - z) ** 2 < (Math.max(p.left, p.right) + 3) ** 2,
      )
    )
      return { y: Math.min(raw, cap), d: 30, width: road.width }
    if (!bucket) return { y: raw, d: 30, width: road.width }
    let min = Infinity,
      cut = Infinity,
      p
    for (const q of bucket) {
      const dx = x - q.x,
        dz = z - q.z
      const dd = dx * dx + dz * dz
      if (dd < min || (dd === min && q.y < p.y)) {
        min = dd
        p = q
      }
      // A wide, lower edge can be closer than the narrower upper centreline.
      // Limit the upper cut with every actual pavement underneath this vertex.
      if (dd > (Math.max(q.left, q.right) + 1.8) ** 2) continue
      const offset = dx * Math.cos(q.h) + dz * Math.sin(q.h)
      if (dd > ((offset < 0 ? q.left : q.right) + 1.8) ** 2) continue
      const along = dx * Math.sin(q.h) - dz * Math.cos(q.h)
      if (Math.abs(along) <= 1.6)
        cut = Math.min(cut, q.y + Math.tan(q.slope) * along + q.bank * offset - 0.11)
    }
    const d = Math.sqrt(min)
    const y = p.y + Math.tan(p.slope) * ((x - p.x) * Math.sin(p.h) - (z - p.z) * Math.cos(p.h))
    const offset = (x - p.x) * Math.cos(p.h) + (z - p.z) * Math.sin(p.h)
    const width = (offset < 0 ? p.left : p.right) + Math.max(0, p.shoulder - 0.8)
    const edge = d - width - 1.65
    const apron = edge > 0 && edge < 14 && mask.painted && mask.apron({ x, z }, 1)
    const t = clamp(edge / (apron ? 13 : 6.8), 0, 1)
    // Bound extrapolation across a forecourt. Never project an uphill
    // road plane all the way across a ravine or an unmeasured water body.
    const plane = y + p.bank * offset - 0.11
    const target = apron ? blend(plane, clamp(plane, raw - 3, raw + 3), clamp(edge / 10, 0, 1)) : plane
    return { d, width, y: Math.min(cap, cut, blend(target, raw, t * t * (3 - 2 * t))) }
  }
  const cover = road.geography?.campCover
  function clearing(p) {
    if (!cover) return false
    const [w, s, e, n] = cover.bounds
    const i = Math.floor(((lon + p.x / sx - w) * 150) / (e - w)),
      j = Math.floor(((n - lat + p.z / sz) * 90) / (n - s))
    return cover.rows[j]?.[i] === '0'
  }
  return { ground, samples, mask, clearing }
}
