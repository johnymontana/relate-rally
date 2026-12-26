// Optional benchmark in the same isolated context as the distribution smoke tests.
export async function sampleFrames(page, first = 874) {
  const start = performance.now()
  await page.tap('[data-driver]')
  await page.waitForSelector('[data-frame] canvas[data-station]')
  const cameraMs = Math.round(performance.now() - start)
  const samples = await page.evaluate(async (startM) => {
    const slider = document.querySelector('[data-scrub]')
    const canvas = document.querySelector('[data-frame] canvas')
    const gl = canvas.getContext('webgl2')
    const pixel = new Uint8Array(4)
    const result = []
    for (let i = -3; i < 20; i++) {
      await new Promise(requestAnimationFrame)
      const before = performance.now()
      slider.value = startM + i * 10
      slider.dispatchEvent(new Event('input', { bubbles: true }))
      if (+canvas.dataset.station !== +slider.value) throw Error('Stale camera')
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      if (i >= 0) result.push(performance.now() - before)
    }
    return result
  }, first)
  await page.tap('[data-driver]')
  samples.sort((a, b) => a - b)
  return { cameraMs, frames: samples.length, p50Ms: samples[9], p95Ms: samples[18] }
}
