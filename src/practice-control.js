import L from 'leaflet'
import { prefs, distance } from './ui.js'
import { practise } from './graph/practice.js'
import { onForget } from './graph/telemetry.js'

export function practiceControl(panel, options, choose, highlights, signal) {
  const toggle = panel.querySelector('[data-practise]')
  const message = panel.querySelector('[data-coach-match]')
  const modal = document.getElementById('modal')
  let match,
    enabled = false,
    epoch = 0
  function reset() {
    const restore = enabled
    enabled = false
    epoch++
    match = null
    toggle.disabled = !prefs.telemetry
    toggle.textContent = 'Practise similar bends'
    toggle.setAttribute('aria-pressed', 'false')
    message.textContent = prefs.telemetry
      ? 'Compare with completed runs on this device for this choice only.'
      : 'Turn on Stage coach in Settings to compare with your completed runs.'
    if (restore) choose(0)
  }
  const release = onForget(reset)
  modal.addEventListener('close', reset)
  reset()
  toggle.onclick = async () => {
    if (enabled || !prefs.telemetry) return reset()
    enabled = true
    const token = ++epoch
    const active = () => token === epoch && enabled && !signal.aborted
    toggle.setAttribute('aria-pressed', 'true')
    toggle.textContent = 'Return to normal selection'
    message.textContent = 'Checking local finishes…'
    const recommendation = await practise(options, prefs, active).catch(() => undefined)
    if (!active()) return
    if (!prefs.telemetry) return reset()
    if (recommendation === undefined) {
      message.textContent = 'Local history unavailable. Your route choices are unchanged.'
      return
    }
    if (!recommendation) {
      message.textContent =
        'No close match. This needs the same issue at a bend on two finishes with matching controls.'
      return
    }
    match = recommendation
    const { index, pattern: p, bends } = match
    const stations = bends.map((b) => distance(b.meters)).join(', ')
    message.textContent =
      'Try ' +
      String.fromCharCode(65 + index) +
      ' · ' +
      p.approach +
      ' ' +
      p.surface +
      ' · ' +
      p.direction +
      ' ' +
      p.grade +
      ' at ' +
      stations +
      '. ' +
      p.runs +
      ' finishes with ' +
      p.incident +
      ' at a similar bend. ' +
      (p.runs >= 4 ? 'Repeated evidence.' : 'Limited evidence.') +
      ' Based on in-game surfaces.' +
      (index === 0 ? '' : ' Route A is the original pick.')
    choose(index)
  }
  return {
    highlight(index) {
      if (match?.index === index)
        L.polyline(
          match.bends.map((b) => b.line),
          { color: '#fff', weight: 5, interactive: false },
        ).addTo(highlights)
    },
    close() {
      epoch++
      enabled = false
      match = null
      release()
      modal.removeEventListener('close', reset)
      toggle.onclick = null
      message.textContent = ''
    },
  }
}
