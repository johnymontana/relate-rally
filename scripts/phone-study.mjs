// Manual observations only. No production imports, device IDs or network calls.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const devices = ['iphone-safari', 'android-chrome', 'high-refresh']
const identity = ['slot', 'device', 'experience', 'build', 'period', 'condition', 'attempt']
const measures = [
  'switches', 'line_error_m', 'corrections', 'call_correct', 'stuck', 'travel_m',
  'latency1_ms', 'latency2_ms', 'latency3_ms', 'latency4_ms', 'latency5_ms',
  'frame_p95_ms', 'thermal_warning', 'fatigue',
]
const header = [...identity, ...measures].join(',')

export function template() {
  const rows = [header]
  for (let i = 0; i < 12; i++) {
    const device = devices[Math.floor(i / 4)]
    const group = i % 4
    const experience = group < 2 ? 'new' : 'experienced'
    const build = group === 0 || group === 3 ? 'web' : 'portable'
    const order = group % 2 ? ['opt-in', 'baseline'] : ['baseline', 'opt-in']
    for (const [period, condition] of order.entries()) {
      for (let attempt = 1; attempt <= 3; attempt++) {
        rows.push(['D' + (i + 1), device, experience, build, period + 1, condition, attempt,
          ...measures.map(() => '')].join(','))
      }
    }
  }
  return rows.join('\n') + '\n'
}

function measure(name, raw) {
  if (raw === '') return null
  const n = Number(raw)
  const count = ['switches', 'corrections', 'fatigue', 'stuck'].includes(name)
  const binary = ['call_correct', 'thermal_warning'].includes(name)
  if (!/^\d+(\.\d+)?$/.test(raw) || !Number.isFinite(n) ||
      (count && !Number.isSafeInteger(n)) || (binary && n !== 0 && n !== 1) ||
      (name.endsWith('_ms') && n === 0) || (name === 'fatigue' && n > 10))
    throw Error('Invalid observation for ' + name)
  return n
}

function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2
}

function metrics(rows) {
  const column = (key) => rows.map((row) => row[key]).filter((n) => n != null)
  const sum = (key) => column(key).reduce((a, b) => a + b, 0)
  const latency = rows.flatMap((r) => measures.slice(6, 11).map((key) => r[key])).sort((a, b) => a - b)
  return {
    switches: sum('switches'),
    lineErrorM: median(column('line_error_m')),
    corrections: sum('corrections'),
    correctFraction: sum('call_correct') / rows.length,
    stuck: sum('stuck'),
    travelM: sum('travel_m'),
    latencyMedianMs: median(latency),
    latencyP95Ms: latency[Math.ceil(0.95 * latency.length) - 1],
    frameP95MedianMs: median(column('frame_p95_ms')),
    thermalWarnings: sum('thermal_warning'),
    fatigueMedian: median(column('fatigue')),
  }
}

export function evaluate(csv) {
  const [heading, ...lines] = csv.trim().split(/\r?\n/)
  if (heading !== header) throw Error('Use the original phone study header')
  const expected = new Set(template().trim().split('\n').slice(1).map((s) => s.split(',').slice(0, identity.length).join(',')))
  const rows = []
  for (const line of lines) {
    const fields = line.split(',')
    const ids = fields.splice(0, identity.length)
    if (fields.length !== measures.length || !expected.delete(ids.join(',')))
      throw Error('Unexpected or duplicate study row')
    const row = Object.fromEntries(identity.map((k, i) => [k, ids[i]]))
    let complete = true
    for (const [i, key] of measures.entries()) {
      const stint = i >= measures.length - 3
      if (stint && row.attempt !== '3') {
        if (fields[i]) throw Error('Record stint observations only on attempt 3')
        continue
      }
      row[key] = measure(key, fields[i])
      if (row[key] === null) complete = false
    }
    if (complete) rows.push(row)
  }
  if (rows.length !== 72) return { decision: 'keep optional', missingRows: 72 - rows.length }
  const results = devices.map((device) => {
    const group = rows.filter((r) => r.device === device)
    const baseline = metrics(group.filter((r) => r.condition === 'baseline'))
    const candidate = metrics(group.filter((r) => r.condition === 'opt-in'))
    const checks = {
      pedals: candidate.switches <= baseline.switches / 2,
      line: candidate.lineErrorM <= baseline.lineErrorM,
      calls: candidate.correctFraction >= 0.9,
      interruption: candidate.stuck === 0 && candidate.travelM === 0,
      latency: candidate.latencyP95Ms < 80,
      pacing: candidate.frameP95MedianMs <= baseline.frameP95MedianMs,
      heat: candidate.thermalWarnings <= baseline.thermalWarnings,
      fatigue: candidate.fatigueMedian <= baseline.fatigueMedian,
    }
    return { device, baseline, candidate, checks }
  })
  const passed = results.every(({ checks }) => Object.values(checks).every(Boolean))
  return { decision: passed ? 'review for rollout' : 'keep optional', results }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , action, file] = process.argv
  if (action === 'template' && !file) process.stdout.write(template())
  else if (action === 'summary' && file) console.log(JSON.stringify(evaluate(readFileSync(file, 'utf8')), null, 2))
  else throw Error('Use template or summary FILE.csv')
}
