import { tick } from './controls.js'

// Keep elapsed driving time and steward decisions independent. Penalties
// count towards cumulative gates and the finish, never towards sector pace.
export class StageClock {
  constructor(gates) {
    this.gates = gates
    this.ticks = 0
    this.penalties = []
    this.added = 0
    this.splits = []
    this.rawSplits = []
    this.lastHit = -Infinity
  }
  get raw() {
    return this.ticks * tick
  }
  get total() {
    return this.raw + this.added
  }
  get sectors() {
    return [...this.rawSplits, this.raw].map((t, i) => t - (this.rawSplits[i - 1] ?? 0))
  }
  charge(kind, distance) {
    const seconds = kind === 'reset' ? 3 : 2
    this.added += seconds
    this.penalties.push({ kind, distance, seconds, tick: this.ticks })
  }
  step(car, handlingV2 = false) {
    this.ticks++
    const hit = handlingV2
      ? car.contactEvent
      : car.impact > 0.05 && this.total - this.lastHit > 1
    if (hit) {
      this.charge(handlingV2 ? car.contactKind : 'barrier', car.s)
      this.lastHit = this.total
    }
    while (this.splits.length < this.gates.length && car.s >= this.gates[this.splits.length]) {
      this.rawSplits.push(this.raw)
      this.splits.push(this.total)
    }
    return hit
  }
}
