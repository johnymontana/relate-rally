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
    update(rpm, power, paused, speaking) {
      source.playbackRate.setTargetAtTime(Math.max(0.36, rpm / 4050), ctx.currentTime, 0.055)
      gain.gain.setTargetAtTime(prefs.sound && !paused ? (0.13 + 0.18 * power) * (speaking ? 0.45 : 1) : 0, ctx.currentTime, 0.04)
    },
    stop() {
      source.stop()
      source.disconnect()
      gain.disconnect()
    },
  }
}

// Band-limited scrub. Allocate only when a driver opts in and actually slips.
export function tyreAudio() {
  let noise, filter, volume
  function update(axle, loose) {
    const audible = ctx && prefs.sound && prefs.tyreFeedback && axle && prefs.tyreVolume
    if (!audible && !noise) return
    if (!noise) {
      const data = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
      const samples = data.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
      noise = ctx.createBufferSource()
      filter = ctx.createBiquadFilter()
      filter.type = 'bandpass'
      filter.Q.value = 1.3
      volume = ctx.createGain()
      volume.gain.value = 0
      noise.buffer = data
      noise.loop = true
      noise.connect(filter).connect(volume).connect(ctx.destination)
      noise.start()
    }
    const tone = axle === 'front' ? 1700 : axle === 'rear' ? 520 : 980
    filter.frequency.setTargetAtTime(tone * (loose ? 0.65 : 1), ctx.currentTime, 0.03)
    volume.gain.setTargetAtTime(audible ? 0.20 * prefs.tyreVolume : 0, ctx.currentTime, 0.025)
  }
  function stop() {
    noise?.stop()
    noise?.disconnect()
    filter?.disconnect()
    volume?.disconnect()
  }
  return { update, stop }
}
