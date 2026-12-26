import { goalNames } from './graph/goals.js'
import { distance } from './ui.js'

export function goalLabel(key, g, scoring = true) {
  const parts = [goalNames[key]]
  if (g.deferred && scoring) parts.push('checked after selection')
  else if (!g.known) parts.push('unknown')
  else if (g.count != null) parts.push(String(g.count))
  else parts.push(distance(g.metres))
  if (g.source) parts.push(g.source)
  if (g.known < g.total - 0.01) parts.push(distance(g.known) + ' of ' + distance(g.total) + ' covered')
  if (scoring && g.bonus) parts.push('−' + g.bonus.toFixed(2) + ' cost')
  return parts.join(' · ')
}
