// Local comparison only. Keep the participant page, scoring key and survey
// outside the game's web assets and never echo individual responses.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export const stations = [874, 924, 955, 991, 1024, 1063]
const size = stations.length * 2
const header = 'station_m,longitude,latitude,surveyed_width_m'
const controls = readFileSync(new URL('../docs/m70-controls.csv', import.meta.url), 'utf8')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((row) => row.split(','))

export function blankSurvey() {
  return [header, ...controls.map((r) => r.slice(0, 3).join(',') + ',')].join('\n') + '\n'
}

// Only the last column is editable. Match by station, never by file order.
// A proxy from the original source file is not an independent measurement.
export function survey(text = blankSurvey()) {
  const [first, ...rows] = text.trim().split(/\r?\n/)
  assert.ok(first === header, 'Use the four-column survey template')
  const known = new Map(controls.map((r) => [Number(r[0]), r]))
  const seen = new Set()
  return rows.map((line) => {
    const fields = line.split(',').map((s) => s.trim())
    const [m, lon, lat, width] = fields
    const station = Number(m)
    const ref = known.get(station)
    assert.ok(fields.length === 4 && ref && !seen.has(station), 'Invalid or duplicate station')
    assert.ok(Number(lon) === Number(ref[1]) && Number(lat) === Number(ref[2]), 'Station moved')
    seen.add(station)
    const surveyed = width === '' ? null : Number(width)
    assert.ok(
      surveyed === null || (/^\d+(?:\.\d+)?$/.test(width) && Number.isFinite(surveyed) && surveyed > 0),
      'Enter a positive width in metres or leave it blank',
    )
    return { station, mapped: Number(ref[3]), surveyed }
  })
}

export function widthScore(widths) {
  const errors = []
  const seen = new Set()
  for (const { station, surveyed, mapped } of widths) {
    if (!Number.isFinite(surveyed) || surveyed <= 0) continue
    assert.ok(Number.isFinite(mapped) && mapped > 0, 'Missing reference width')
    assert.ok(controls.some(([m]) => Number(m) === station) && !seen.has(station), 'Invalid or duplicate station')
    seen.add(station)
    errors.push(Math.abs(mapped - surveyed))
  }
  errors.sort((a, b) => a - b)
  const n = errors.length
  const median = n ? (errors[Math.floor(n / 2)] + errors[Math.floor((n - 1) / 2)]) / 2 : null
  return { independent: n, medianErrorM: median, passed: n === 20 && median < 0.5 }
}

export function blankPanel(study) {
  return {
    study,
    driver: '',
    familiar: null,
    views: Array.from({ length: size }, (_, i) => ({
      count: i + 1,
      preference: null,
      leftRecognized: null,
      rightRecognized: null,
    })),
  }
}

export function scorePanels({ study, key }, panels) {
  assert.ok(typeof study === 'string' && study.trim() && Array.isArray(key) && key.length === size, 'Invalid study key')
  const poses = new Set()
  const byNumber = new Map()
  for (const item of key) {
    const { count, reverse, i, enhanced } = item
    assert.ok(Number.isInteger(count) && count >= 1 && count <= size && !byNumber.has(count), 'Invalid view number')
    assert.ok(typeof reverse === 'boolean' && Number.isInteger(i) && i >= 0 && i < stations.length, 'Invalid pose')
    assert.ok(['left', 'right'].includes(enhanced), 'Invalid side')
    poses.add(reverse + '/' + i)
    byNumber.set(count, item)
  }
  assert.ok(poses.size === size, 'Repeated pose in key')
  const drivers = new Set()
  const scored = []
  let incomplete = 0
  assert.ok(Array.isArray(panels), 'Expected an array of driver panels')
  for (const panel of panels) {
    assert.ok(panel.study === study, 'Responses belong to a different study')
    assert.ok(typeof panel.driver === 'string' && panel.driver.trim(), 'Missing anonymous driver code')
    const driver = panel.driver.trim()
    assert.ok(!drivers.has(driver), 'Duplicate driver')
    drivers.add(driver)
    assert.ok(typeof panel.familiar === 'boolean' && Array.isArray(panel.views), 'Invalid driver panel')
    if (!panel.familiar) continue
    const seen = new Set()
    const answers = []
    for (const { count, preference, leftRecognized, rightRecognized } of panel.views) {
      const pose = byNumber.get(count)
      assert.ok(pose && !seen.has(count), 'Unknown or duplicate view')
      seen.add(count)
      if ([preference, leftRecognized, rightRecognized].includes(null)) continue
      assert.ok(['left', 'right', 'unsure'].includes(preference), 'Invalid preference')
      assert.ok(typeof leftRecognized === 'boolean' && typeof rightRecognized === 'boolean', 'Invalid recognition')
      answers.push({
        reverse: pose.reverse,
        preferred: preference === pose.enhanced,
        pilot: pose.enhanced === 'left' ? leftRecognized : rightRecognized,
        control: pose.enhanced === 'left' ? rightRecognized : leftRecognized,
      })
    }
    if (answers.length === size) scored.push(...answers)
    else incomplete++
  }
  // Each included driver has exactly six answers per direction, hence equal weight.
  function stats(rows) {
    const rate = (k) => (rows.length ? rows.filter((r) => r[k]).length / rows.length : null)
    return { preference: rate('preferred'), pilot: rate('pilot'), control: rate('control') }
  }
  const complete = scored.length / size
  const overall = stats(scored)
  return {
    drivers: complete,
    incomplete,
    ...overall,
    uphill: stats(scored.filter((a) => !a.reverse)),
    downhill: stats(scored.filter((a) => a.reverse)),
    passed: complete >= 10 && overall.preference >= 0.7 && overall.pilot > overall.control,
  }
}
