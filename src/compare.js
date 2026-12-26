import { practiceControl } from './practice-control.js'
import { goalLabel } from './goal-labels.js'
import L from 'leaflet'
import { distance as metres } from './geo/presets.js'
import { distance, esc, percentage, surfaceSummary } from './ui.js'

const colors = ['#ff575d', '#5ce7ce', '#ffbe58']
const coordinates = (route) => route.map(([x, y]) => [y, x])
const label = (i) => String.fromCharCode(65 + i)

// Clip by station rather than nearest point, so returning on a nearby
// switchback does not select an earlier visit.
function goalLines(route, ranges, horizontal) {
  const lengths = [0]
  for (let i = 1; i < route.length; i++) {
    const step = metres(route[i - 1], route[i])
    lengths.push(lengths[i - 1] + (horizontal ? step : Math.hypot(step, route[i][2] - route[i - 1][2])))
  }
  const total = lengths.at(-1)
  return ranges.map(([a, b]) => {
    const line = []
    for (let i = 1; i < route.length; i++) {
      const l = lengths[i - 1],
        r = lengths[i]
      if (l >= b * total) break
      if (r <= a * total || l === r) continue
      function at(m) {
        const t = (m - l) / (r - l)
        return [1, 0].map((k) => route[i - 1][k] * (1 - t) + route[i][k] * t)
      }
      if (!line.length) line.push(at(Math.max(l, a * total)))
      line.push(at(Math.min(r, b * total)))
    }
    return line
  })
}

function chart(route) {
  const levels = route.map((p) => p[2])
  const bottom = Math.min(...levels),
    height = Math.max(1, Math.max(...levels) - bottom)
  const station = [0]
  for (let i = 1; i < route.length; i++) station.push(station[i - 1] + metres(route[i - 1], route[i]))
  const points = levels
    .map(
      (y, i) =>
        ((station[i] * 180) / station.at(-1)).toFixed(1) +
        ',' +
        (26 - (24 * (y - bottom)) / height).toFixed(1),
    )
    .join(' ')
  return (
    '<svg viewBox="0 0 180 28" role="img" aria-label="Relative elevation profile"><polyline fill="none" stroke="currentColor" stroke-width="2" points="' +
    points +
    '"/></svg>'
  )
}

function explanation(option) {
  const { match: m, selection: s, preferences: p } = option
  const misses = []
  if (p.distance && Math.abs(option.length - p.distance) > p.distance * 0.1) misses.push('distance')
  if (p.elevation !== 'any' && p.elevation !== m.elevation) misses.push('elevation')
  if (p.difficulty !== 'any' && p.difficulty !== m.difficulty) misses.push('difficulty')
  if (p.surface !== 'any' && m.surfaces[p.surface] < 0.8) misses.push('surface')
  return (
    (misses.length ? 'Partial match · ' + misses.join(', ') : 'Matches preferences') +
    ' · ' +
    percentage(m.inferred) +
    ' estimated surface. Planning cost ' +
    s.loss.toFixed(2) +
    ' (length ' +
    s.distanceLoss.toFixed(2) +
    ', elevation ' +
    s.elevationLoss.toFixed(2) +
    ', surface ' +
    s.surfaceLoss.toFixed(2) +
    ', turns ' +
    s.cornerLoss.toFixed(2) +
    (s.goals ? ', less goal bonuses ' + (s.base - s.loss).toFixed(2) : '') +
    ').'
  )
}

// One short-lived chooser per request. Keep the full network, search objects
// and unused candidates out of the stage snapshot and the inspector.
export function compareRoutes(panel, overlay, fit, options, signal) {
  return new Promise((resolve) => {
    const lines = options.map((o) => coordinates(o.route))
    overlay.clearLayers()
    const layers = lines.map((line, i) =>
      L.polyline(line, { color: colors[i], interactive: false }).addTo(overlay),
    )
    fit(L.latLngBounds(lines.flat()))
    const info = panel.querySelector('[data-summary]')
    const cards = panel.querySelector('[data-route-list]')
    const confirm = panel.querySelector('[data-choose]')
    const routes = options.length
    panel.querySelector('[data-count]').textContent =
      routes === 1 ? 'One distinct route' : 'Compare ' + routes + ' routes'
    panel.querySelector('[data-search-budget]').textContent =
      options[0].network.candidates +
      ' routes scored in a bounded search. ' +
      (routes < 3 ? 'No other qualifying routes in this search. ' : '') +
      (options[0].lockedMetres
        ? distance(options[0].lockedMetres) + ' locked on every route, included in shared distance. '
        : '') +
      (options.some(o => o.fit || o.structureMetrics)
        ? 'Fitted distances and climbs are shown where available. Order and scores use the original search.'
        : 'Planning distances are approximate. Lower cost is a closer match.')
    cards.innerHTML = options
      .map((o, i) => {
        const { match: m } = o
        const fit = o.structureMetrics ?? o.fit?.metrics
        const shared = options
          .map((other, j) =>
            j === i
              ? ''
              : distance(i > j ? o.selection.shared[j] : other.selection.shared[i]) + ' with ' + label(j),
          )
          .filter(Boolean)
        return (
          '<button type="button" data-route-index="' +
          i +
          '" style="--route:' +
          colors[i] +
          '"><strong>' +
          label(i) +
          ' · ' +
          distance(fit?.length ?? o.length) +
          ' · ' +
          esc(m.elevation) +
          '</strong>' +
          '<span>' +
          esc(o.name) +
          ' · ' +
          esc(m.difficulty) +
          ' turns</span>' +
          '<span>' +
          esc(surfaceSummary(m.surfaces)) +
          ' · ' +
          distance(fit?.climb ?? m.climb) +
          ' climb</span>' +
          (fit
            ? '<span>Fitted · ' + fit.turns + ' bends</span>'
            : o.fit
              ? '<span>Standard elevation</span>'
              : '') +
          chart(
            fit
              ? o.frozen.points.map((p) => [
                  o.frozen.lon + p.x / o.frozen.sx,
                  o.frozen.lat - p.z / o.frozen.sz,
                  o.frozen.alt + p.y,
                ])
              : o.route,
          ) +
          (shared.length ? '<span>Shared · ' + shared.join(' · ') + '</span>' : '') +
          '</button>'
        )
      })
      .join('')
    let selected = 0
    const buttons = [...cards.children]
    const proof = panel.querySelector('[data-proof]')
    const highlights = L.layerGroup().addTo(overlay)
    function showGoals(i) {
      highlights.clearLayers()
      proof.replaceChildren()
      const { selection, route } = options[i]
      if (!selection.goals) return
      const title = document.createElement('p')
      title.textContent = 'Choose a goal to highlight the contributing stretches in white.'
      proof.append(title)
      for (const [key, g] of Object.entries(selection.goals)) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = goalLabel(key, g)
        button.dataset.highlight = key
        button.disabled = !g.ranges.length
        button.setAttribute('aria-pressed', 'false')
        button.onclick = () => {
          const enable = button.getAttribute('aria-pressed') !== 'true'
          for (const b of proof.querySelectorAll('button'))
            b.setAttribute('aria-pressed', String(b === button && enable))
          highlights.clearLayers()
          if (!enable) return
          const lines = goalLines(route, g.ranges, !!g.source)
          L.polyline(lines, { color: '#fff', weight: 4, interactive: false }).addTo(highlights)
        }
        proof.append(button)
      }
    }
    function choose(i) {
      selected = i
      buttons.forEach((button, j) => {
        button.setAttribute('aria-pressed', String(i === j))
        layers[j].setStyle({
          weight: i === j ? 6 : 4,
          opacity: i === j ? 1 : 0.78,
          dashArray: i === j ? null : '6 6',
        })
      })
      layers[i].bringToFront()
      showGoals(i)
      practice.highlight(i)
      info.textContent = explanation(options[i])
      confirm.textContent = 'Build route ' + label(i)
    }
    buttons.forEach((button, i) => (button.onclick = () => choose(i)))
    const practice = practiceControl(panel, options, choose, highlights, signal)
    choose(0)
    function close(result) {
      practice.close()
      signal.removeEventListener('abort', abort)
      confirm.onclick = null
      cards.replaceChildren()
      proof.replaceChildren()
      overlay.clearLayers()
      resolve(result)
    }
    const abort = () => close(null)
    signal.addEventListener('abort', abort, { once: true })
    confirm.onclick = () => close(options[selected])
    buttons[0].focus({ preventScroll: true })
  })
}
