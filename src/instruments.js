import { brakingLead, localCalls, tyreState } from './co-driver.js'
import { hintReader } from './graph/context.js'
import { esc, icon, prefs, clock, liveries } from './ui.js'

const metres = (value) =>
  prefs.units === 'km' ? Math.round(value) + ' m' : Math.round(value * 3.28084) + ' ft'
const turnIcon = (note) => (note.direction === 'left' ? 'ArrowUpLeft' : 'ArrowUpRight')

export function instruments(root, graph) {
  const get = (id) => root.querySelector('#' + id)
  const turn = get('turn'),
    meter = get('meters'),
    context = get('pace-context'),
    after = get('after'),
    surface = get('surface'),
    balance = get('balance'),
    grip = get('grip'),
    tyres = get('tyres'),
    gas = get('gas-meter'),
    brake = get('brake-meter')
  const spans = graph.surfaceSpans
  let cue = '',
    next,
    index = 0,
    until = 0
  const hint = hintReader(graph.context)
  const voice = localCalls()
  let axle = '', shown = '', since = 0, announced = '', warned = '', linkedCue = '', earlyCue = ''
  draw.voice = voice
  draw.silence = () => {
    voice.reset()
    announced = warned = ''
  }
  function draw(car, input, now, racing = true) {
    const note = graph.noteAt(car.s)
    const finish = note.direction === 'finish'
    const key = note.direction + Math.round((car.s + note.distance) * 100)
    if (cue !== key) {
      cue = key
      turn.innerHTML = finish ? icon('Finish', 28) : icon(turnIcon(note), 30, 3) + note.grade
      turn.style.background = finish
        ? '#14161b'
        : note.grade < 3
          ? '#db1b28'
          : note.grade < 5
            ? '#aa5400'
            : '#007956'
      next = finish ? null : graph.noteAt(car.s + note.distance + 0.01, true)
      after.innerHTML =
        next && next.direction !== 'finish' && next.distance < 115
          ? `<small>INTO</small>${icon(turnIcon(next), 19, 3)}${next.grade}`
          : ''
    }
    // Give tight linked turns several seconds of advance notice on fast approaches.
    const linked = next && next.direction !== 'finish' && next.distance < 115 ? next : null
    const lead = prefs.earlyCalls
      ? Math.max(brakingLead(car, note), linked ? brakingLead(car, note, linked) : 0)
      : 0
    const preview = Math.max(linked?.grade <= 2 ? 100 : 58, car.u * 4.2, lead)
    if (car.reverse || car.u < 0 || !prefs.earlyCalls) earlyCue = ''
    else if (note.distance <= lead) earlyCue = key
    turn.classList.toggle('tight', !finish && note.grade <= 2 &&
      (earlyCue === key || note.distance < Math.max(130, car.u * 5)))
    const hintText = hint(car.s, car.reverse)
    context.hidden = !hintText || !prefs.contextNotes || finish
    context.textContent = context.hidden ? '' : hintText
    meter.textContent = metres(note.distance)
    while (index > 0 && spans[index - 1].end * graph.length > car.s) index--
    while (index < spans.length - 1 && spans[index].end * graph.length <= car.s) index++
    const offset = car.reverse ? -1 : 1
    const change = spans[index + offset]
    const delta = change
      ? Math.abs(spans[car.reverse ? index - 1 : index].end * graph.length - car.s)
      : Infinity
    const alert = delta < Math.max(75, Math.abs(car.u) * 4, lead)
    // Keep the second bend visible during braking, including the transition
    // itself. A falling approach speed must not hide a call already read.
    const icyPair = prefs.earlyCalls && alert && change.surface === 'ice' &&
      linked?.grade <= 2 && delta < note.distance && note.distance - delta < 180 && car.u > 14
    if (car.reverse || car.u < 0) linkedCue = ''
    else if (linked && (note.distance <= preview || icyPair)) linkedCue = key
    after.hidden = !linked || linkedCue !== key
    if (racing) {
      const speakTurn = !finish && (note.distance <= preview || !after.hidden) && announced !== key
      const surfaceKey = alert ? index + '/' + change.surface : ''
      const speakChange = alert && surfaceKey !== warned
      const parts = []
      if (speakChange) parts.push(change.surface + ' ahead')
      if (speakTurn) {
        parts.push(note.direction + ' ' + note.grade)
        if (!after.hidden) parts.push('into ' + linked.direction + ' ' + linked.grade)
      }
      voice.update(prefs, car, key + '/' + surfaceKey + '/' + speakTurn, parts.join(', '), () => {
        if (speakTurn) announced = key
        if (speakChange) warned = surfaceKey
      })
    }
    if (alert && !after.hidden) context.hidden = true
    surface.textContent = spans[index].surface + (alert ? ' → ' + change.surface + ' ' + metres(delta) : '')
    surface.classList.toggle('changing', alert)
    const candidate = prefs.tyreFeedback ? tyreState(car, axle) : ''
    if (candidate !== axle) {
      axle = candidate
      since = now
    }
    if (!prefs.tyreFeedback || now - since >= (axle ? 65 : 130)) shown = axle
    if (tyres) tyres.textContent = shown === 'front' ? 'FRONT' : shown === 'rear' ? 'REAR' : shown ? 'BOTH' : ''
    const label = input.hand
      ? 'HAND'
      : car.lock > 0.25
        ? 'LOCK'
        : car.absActive
          ? 'ABS'
          : car.tcActive
            ? 'TC'
            : car.spinSlip > 0.25
              ? 'SPIN'
              : car.slip > 0.55
                ? 'SLIDE'
                : Math.abs(car.guidance) > 0.015
                  ? 'ASSIST'
                  : ''
    if (label) until = now + 160
    if (label || now > until || now === 0) grip.textContent = label
    balance.style.left = 50 + input.side * 48 + '%'
    gas.style.transform = 'scaleX(' + input.gas + ')'
    brake.style.transform = 'scaleX(' + input.brake + ')'
    return shown
  }
  draw.reset = (m) => {
    hint.reset(m)
    voice.reset()
    announced = warned = axle = shown = linkedCue = earlyCue = ''
    until = since = 0
    grip.textContent = ''
  }
  return draw
}

export function debrief(report) {
  if (!report) return ''
  const rows = report.corners
    .filter((c) => c.near && c.count)
    .map((c) => {
      const location = esc(c.direction) + ' ' + c.grade + ' · ' + metres(c.meters) + ' · ' + esc(c.surface)
      const entry =
        c.sequence ? 'Braking into sequence' : c.brakeAt == null
          ? 'No brake detected on approach'
          : metres(Math.abs(c.brakeAt)) + (c.brakeAt >= 0 ? ' before' : ' after') + ' apex'
      const details = [
        [c.off, 'off road'],
        [c.locks, 'locked'],
        [c.wheelspin, 'wheelspin'],
        [c.slides, 'sliding'],
        [c.overlap, 'overlap'],
        [c.hand, 'handbrake'],
      ]
        .filter(([ticks]) => ticks)
        .map(([ticks, label]) => (ticks / 10).toFixed(1) + ' s ' + label)
      if (c.impacts) details.push(c.impacts + ' impact' + (c.impacts === 1 ? '' : 's'))
      if (c.resets) details.push(c.resets + ' reset' + (c.resets === 1 ? '' : 's'))
      return `<li><b>${location}</b><br>${entry} · ${c.corrections} corrections${details.length ? '<br>' + details.join(' · ') : ''}</li>`
    })
  const runs = report.recent.map(({ seconds, controls: c }, i) => {
    const input =
      c.device === 'touch' || !c.device ? (c.mode === 'pad' ? 'thumb' : c.mode) + ' · ' + c.pedals : c.device
    const aids = [
      c.abs ? 'ABS' : '',
      c.tc ? 'TC' : '',
      c.counter ? 'countersteer' : '',
      c.assist !== 'off' ? c.assist + ' guidance' : '',
    ].filter(Boolean)
    return `<li><b>${clock(seconds)} · ${i ? 'Previous ' + i : 'This run'}</b><br>
     ${esc(liveries[c.livery]?.name)} · ${esc(c.profile)} · ${c.manual ? 'manual' : 'auto'}<br>
     ${esc(input)} · ${Math.round(c.sensitivity * 100)}% sensitivity<br>
     ${esc(aids.join(' · ') || 'Aids off')}</li>`
  })
  return `<section class="debrief"><h3>Stage coach</h3>
    <p>${esc(report.summary)}</p><p>${esc(report.advice)}</p>
    ${report.comparison ? '<p>' + esc(report.comparison) + '</p>' : ''}
    ${!report.saved ? '<p>History unavailable. This run could not be saved.</p>' : ''}
    ${rows.length ? `<details><summary>Corner breakdown (${rows.length})</summary><ol>${rows.join('')}</ol></details>` : ''}
    ${runs.length > 1 ? `<details><summary>Compare setups (${runs.length})</summary><ol>${runs.join('')}</ol></details>` : ''}
    </section>`
}
