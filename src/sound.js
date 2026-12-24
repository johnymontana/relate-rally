import { prefs } from './ui.js'
let ctx, source, gain, engine
export function unlock() {
  if (!window.AudioContext) return
  ctx ??= new AudioContext()
  ctx.resume().catch(() => {})
  engine ??= fetch('/engine.mp3')
    .then((r) => r.arrayBuffer())
    .then((b) => ctx.decodeAudioData(b))
    .catch(() => null)
}
export function mute() {
  if (!prefs.sound && gain) gain.gain.value = 0
}
export async function motor() {
  const buffer = await engine
  if (!buffer) return { update() {}, stop() {} }
  gain = ctx.createGain()
  gain.gain.value = 0
  gain.connect(ctx.destination)
  source = ctx.createBufferSource()
  source.buffer = buffer
  source.loopStart = 1.65
  source.loopEnd = 5.7
  source.loop = true
  source.connect(gain)
  source.start(0, source.loopStart)
  return {
    update(rpm, power, paused) {
      source.playbackRate.setTargetAtTime(Math.max(0.36, rpm / 4050), ctx.currentTime, 0.055)
      gain.gain.setTargetAtTime(prefs.sound && !paused ? 0.13 + 0.18 * power : 0, ctx.currentTime, 0.04)
    },
    stop() {
      source.stop()
      source.disconnect()
      gain.disconnect()
    },
  }
}
