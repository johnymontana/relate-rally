import { button, icon, prefs, save } from './ui.js'
import { drivingDefaults, profiles, profileFor, ranges, preferences } from './controls.js'
import { practice } from './controls-practice.js'
import { mountPads } from './pads.js'
import { motionSteering, requestTilt } from './motion.js'
import { clearTelemetry } from './graph/index.js'
import './settings.css'

const options = {
  units: ['Units', ['km', 'Metric'], ['mi', 'Imperial']],
  camera: ['Camera', [0, 'Chase'], [1, 'Far'], [2, 'Hood']],
  quality: ['Graphics', ['auto', 'Auto'], ['low', 'Low'], ['high', 'High']],
  mode: ['Steering', ['pad', 'Thumb'], ['wheel', 'Wheel'], ['arrows', 'Arrows'], ['tilt', 'Tilt']],
  pedals: ['Pedals', ['split', 'Split'], ['rocker', 'Rocker'], ['buttons', 'Buttons']],
  profile: ['Driver aids', ['beginner', 'Beginner'], ['sport', 'Sport'], ['simulation', 'Simulation']],
  assist: ['Road guidance', ['off', 'Off'], ['light', 'Light'], ['strong', 'Strong']],
  manual: ['Gearbox', [false, 'Auto'], [true, 'Manual']],
  leftHanded: ['Layout', [false, 'Standard'], [true, 'Mirrored']],
}
for (const [key, label] of Object.entries({
  sound: 'Master sound',
  precision: 'Precision touch',
  flickShift: 'Shift with a flick',
  handlingV2: 'Revised handling',
  earlyCalls: 'Early calls',
  voice: 'Spoken calls',
  tyreFeedback: 'Tyre feedback',
  telemetry: 'Stage coach',
  contextNotes: 'Contextual pace notes',
  haptics: 'Vibration',
  abs: 'Anti-lock brakes',
  tc: 'Traction control',
  counter: 'Countersteer help',
})) {
  options[key] = [label, [false, 'Off'], [true, 'On']]
}

function choice(key, disabled = false) {
  const [label, ...list] = options[key]
  const independent = key === 'pedals' && prefs.mode === 'tilt'
  return `<div class="setup-choice" role="group" aria-label="${label}"><b>${label}${key === 'profile' && prefs.profile === 'custom' ? ' · Custom' : ''}</b><div>${list
    .filter(([value]) => !independent || value !== 'rocker')
    .map(
      ([value, title]) =>
        `<button data-key="${key}" data-val="${value}" ${disabled ? 'disabled' : ''} aria-pressed="${value === prefs[key]}">${title}</button>`,
    )
    .join('')}</div></div>`
}
function format(key) {
  return Math.round(prefs[key] * (['lift', 'inset'].includes(key) ? 1 : 100)) + '%'
}
function slider(key, label) {
  const [min, max, step] = ranges[key]
  return `<label class="setup-slider"><span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" data-range="${key}" value="${prefs[key]}"><output>${format(key)}</output></label>`
}
const tips = {
  pad: 'Land anywhere on the thumb pad and slide sideways. Lift to straighten.',
  arrows: 'Hold to build steering lock. Slide across to countersteer.',
  wheel: 'Trace the rim from any starting point. Lift to straighten.',
  tilt: 'Hold the phone at your driving angle, then roll it like a steering wheel. Resume to set a new centre.',
  split: 'Press higher for more pressure. Slide across or use two fingers to overlap pedals.',
  buttons: 'Hold for full pressure. Use separate fingers for simultaneous gas and brake.',
  rocker: 'Slide up for gas or down for brake. The middle is neutral.',
}
const layoutKeys = ['leftHanded', 'lift', 'inset', 'size', 'opacity']

function page(tab, inRace) {
  if (tab === 'Game') {
    const offerDefaults = !inRace && Object.keys(drivingDefaults).some((key) => prefs[key] !== drivingDefaults[key])
    return `
    ${offerDefaults ? `<button class="setup-action" id="driving-defaults" aria-describedby="default-options">Use driving defaults</button>
    <p id="default-options">Turn on Precision touch, Revised handling, Early calls and Tyre feedback. All other settings stay the same.</p>` : ''}
    ${choice('units')}${choice('camera')}${slider('motion', 'Camera motion')}
    ${inRace ? '' : choice('quality')}${choice('sound')}
    ${choice('tyreFeedback')}
    ${prefs.tyreFeedback ? slider('tyreVolume', 'Tyre volume') : ''}
    <p>See front or rear grip loss beside the instruments and hear tyre slip.</p>
    ${choice('earlyCalls')}${choice('voice')}
    ${prefs.voice ? slider('voiceVolume', 'Voice volume') : ''}
    <p>Early calls use your approach speed and grip. Spoken calls need a local English voice and master sound.</p>
    ${navigator.vibrate ? choice('haptics') : '<p>Vibration is unavailable in this browser.</p>'}
    ${choice('contextNotes')}
    <p>Show short road and landmark hints alongside bend calls on supported custom courses.</p>
    ${choice('telemetry')}
    <p>Optional coaching compares your last eight finishes per stage on this device. Only completed runs are saved. Changing the driving setup mid-run skips coaching until restart.</p>
    <button class="setup-action" id="forget">Clear coaching history</button>
    <h3>${icon('Keyboard')} Keyboard &amp; gamepad</h3>
    <div class="legend"><b>WASD / Arrows</b>Steer, throttle, brake<b>Space / V</b>Handbrake / Reverse<b>Q / E</b>Shift down / up<b>C / R</b>Camera / Reset<b>Esc / P</b>Pause</div>
    <p>Standard gamepad · Left stick to steer, triggers for brake and gas, A for handbrake, B for reverse, bumpers to shift and Start to pause.</p>
    <p><a href="/geo/credits.html" target="_blank" rel="noopener">Map credits</a> · <a href="/malmo/credits.html" target="_blank" rel="noopener">Malmö credits</a> · <a href="/pikes/credits.html" target="_blank" rel="noopener">Pikes Peak credits</a> · <a href="/licenses.txt" target="_blank" rel="noopener">Third-party licenses</a></p>`
  }
  if (tab === 'Handling')
    return `
    ${choice('handlingV2', inRace)}
    <p>${inRace ? 'Change handling in the main menu.' : 'Each axle responds to grip changes separately. Shoulder drag builds gradually. Switch off for Classic handling. Each model keeps its own times.'}</p>
    ${choice('profile')}
    <p>Beginner helps catch slides. Sport leaves you in charge of wheelspin. Simulation gives you manual shifts with all aids off.</p>
    ${choice('assist')}${choice('counter')}${choice('abs')}${choice('tc')}${choice('manual')}
    <h3>Rally techniques</h3>
    <p><b>Trail braking</b> · Ease off the brake as you add steering. If LOCK appears, ease the pressure.</p>
    <p><b>Left-foot braking</b> · Hold a little gas and dab the brake with a second finger to load the nose.</p>
    <p><b>Scandinavian flick</b> · On a loose approach, steer briefly away, lift, then turn in. Catch the slide with opposite lock and unwind as grip returns.</p>
    <p><b>Hairpins</b> · Brake first, turn, tap the handbrake and release. Feed in gas gently as you straighten. Ease back if SPIN appears.</p>`
  const tilt = prefs.mode === 'tilt'
  const practice = `<div class="try-pads"><div class="pads-root" data-preview></div><output aria-label="Practice inputs" aria-live="off"></output></div>`
  if (tab === 'Layout')
    return `${practice}${choice('leftHanded')}
    ${slider('size', 'Button size')}${slider('opacity', 'Opacity')}${slider('lift', 'Raise')}${slider('inset', 'Move inward')}
    <p>Try the controls above. Size and position adapt to keep the centre clear and controls within reach.</p>
    <button class="setup-action" id="restore">Reset layout</button>`
  return `${choice('mode')}${practice}
    ${tilt ? '<button class="setup-action" id="zero">Centre tilt</button>' : ''}
    <p>${tips[prefs.mode]} RAW shows your input, SET shows steering after filtering and ° shows wheel angle. Try holding 25% brake.</p>
    ${prefs.mode === 'pad' || (!tilt && prefs.pedals === 'split') ? choice('precision') + '<p>Precision touch keeps steering even near the edge and lets you coast between split pedals. Lift and tap the disc to use the handbrake.</p>' : ''}
    ${prefs.mode === 'pad' && prefs.manual ? choice('flickShift') + '<p>Slide up or down on the thumb pad to shift once while steering. Lift to re-arm. The + and − buttons always work.</p>' : ''}
    ${choice('pedals')}
    <p>${tilt ? 'Tilt puts one pedal under each thumb. ' + (prefs.pedals === 'buttons' ? tips.buttons : 'Press higher for more pressure.') : tips[prefs.pedals]}</p>
    ${slider('sensitivity', 'Sensitivity')}${slider('deadzone', 'Dead zone')}${slider('returnRate', 'Self-centring')}
    <p>Tap the brake disc to lock the rear wheels. To reverse, stop, release gas and tap R. Apply gas to back up. Stop and tap D to drive forward.</p>`
}

export function openSettings(done, inRace = false) {
  const dialog = document.getElementById('modal')
  const tabs = ['Game', 'Controls', 'Handling', 'Layout']
  let tab = inRace ? 'Controls' : 'Game',
    pads,
    sensor,
    animation,
    mounted = true,
    request = 0
  dialog.classList.add('setup')
  dialog.setAttribute('aria-labelledby', 'setup-name')
  dialog.innerHTML = `<div class="panel-head"><h2 id="setup-name"><i class="speedmarks"></i>Settings</h2>${button('dismiss', 'Close', 'X')}</div>
    <div class="setup-tabs">${tabs.map((name) => `<button data-tab="${name}">${name}</button>`).join('')}</div>
    <section class="setup-body"><div role="status"></div><div class="setup-page"></div></section>`
  const find = (q) => dialog.querySelector(q)
  const status = find('[role=status]'),
    body = find('.setup-body')
  function release() {
    cancelAnimationFrame(animation)
    sensor?.stop()
    pads?.destroy()
    sensor = pads = null
  }
  function preview() {
    const preview = find('.try-pads')
    if (!preview) return
    release()
    const meter = preview.querySelector('output')
    const { car, driver, advance } = practice(prefs)
    let last = performance.now()
    const percent = (v) => Math.round(100 * v) + '%'
    const axis = (v) => (v < 0 ? '←' : v > 0 ? '→' : '·') + percent(Math.abs(v))
    function display(now) {
      const rejected = advance(now, (now - last) / 1000)
      last = now
      const state = driver.value
      const raw = driver.sources.get(prefs.mode === 'tilt' ? 'tilt' : 'touch')?.side ?? 0
      const metric = prefs.units === 'km'
      const speed = Math.round(Math.hypot(car.u, car.v) * (metric ? 3.6 : 2.23694))
      const lines = [
        'RAW ' + axis(raw),
        'SET ' + axis(state.side),
        Math.round(car.steer * 180 / Math.PI) + '°',
        'GAS ' + percent(state.gas),
        'BRK ' + percent(state.brake),
        speed + (metric ? ' km/h' : ' mph'),
        rejected ? 'BLOCKED' : state.hand ? 'HAND' : car.reverse ? 'R' : 'D' + car.gear,
      ].join('\n')
      if (meter.textContent !== lines) meter.textContent = lines
      pads.display(car, state)
      animation = requestAnimationFrame(display)
    }
    pads = mountPads(preview.querySelector('.pads-root'), prefs, (next, time) => {
      driver.send('touch', next, time)
    })
    if (prefs.mode === 'tilt') {
      sensor = motionSteering(
        prefs,
        (side) => driver.send('tilt', { side }),
        () => {
          status.textContent = 'No motion readings. Try Tilt again or select Thumb.'
          body.scrollTop = 0
        },
      )
    }
    display(last)
  }
  function render(message = '', reset = false) {
    release()
    const scroll = reset ? 0 : body.scrollTop
    dialog
      .querySelectorAll('[data-tab]')
      .forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab))
    status.textContent = message
    find('.setup-page').innerHTML = page(tab, inRace)
    preview()
    body.scrollTop = message ? 0 : scroll
  }
  dialog.oninput = (e) => {
    const key = e.target.dataset.range
    if (!key) return
    prefs[key] = e.target.valueAsNumber
    e.target.nextElementSibling.textContent = format(key)
    save()
    if (layoutKeys.includes(key)) preview()
  }
  dialog.onclick = async (e) => {
    const b = e.target.closest('button')
    if (e.target === dialog || b?.id === 'dismiss') return dialog.close()
    if (!b) return
    const { key, val } = b.dataset
    const seq = ++request
    if (b.dataset.tab) {
      tab = b.dataset.tab
      render('', true)
    } else if (b.id === 'zero') sensor?.center()
    else if (b.id === 'restore') {
      const defaults = preferences()
      for (const key of layoutKeys) prefs[key] = defaults[key]
      save()
      render()
    } else if (b.id === 'driving-defaults' && !inRace) {
      Object.assign(prefs, drivingDefaults)
      save()
      render('Driving defaults applied.')
      find('[data-tab=Game]').focus()
    } else if (b.id === 'forget') {
      if (!b.dataset.confirm) {
        b.dataset.confirm = 'yes'
        b.textContent = 'Confirm deletion of all coaching history'
        return
      }
      b.disabled = true
      let text = 'Coaching history cleared. Personal bests and courses are unchanged.'
      try {
        await clearTelemetry()
      } catch {
        text = 'Could not clear history. Check browser storage access.'
      }
      if (mounted && request === seq) render(text)
    } else if (key) {
      if (key === 'handlingV2' && inRace) return
      let warning = ''
      const value = options[key].slice(1).find(([v]) => String(v) === val)[0]
      if (key === 'mode' && value === 'tilt') {
        warning = await requestTilt()
        if (!mounted || seq !== request || !dialog.open) return
      }
      if (key === 'profile') Object.assign(prefs, profiles[value])
      else prefs[key] = warning ? 'pad' : value
      if (prefs.mode === 'tilt' && prefs.pedals === 'rocker') prefs.pedals = 'split'
      prefs.profile = profileFor(prefs)
      save()
      render(warning)
      find(`[data-key="${key}"][data-val="${val}"]`)?.focus({ preventScroll: true })
    }
  }
  dialog.onclose = () => {
    mounted = false
    release()
    dialog.onclose = dialog.onclick = dialog.oninput = null
    dialog.classList.remove('setup')
    dialog.removeAttribute('aria-labelledby')
    dialog.replaceChildren()
    done()
  }
  dialog.showModal()
  render()
}
