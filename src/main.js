import '@fontsource/barlow-condensed/latin-800-italic.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow/latin-700.css'
import '@fontsource/barlow/latin-800-italic.css'
import '@fontsource/barlow/latin-900-italic.css'
import './style.css'
import {
  icon,
  esc,
  $,
  button,
  clock,
  prefs,
  save,
  distance,
  notify,
  surfaceSummary,
  percentage,
} from './ui.js'
import { presets, defaultStage } from './geo/index.js'
import { loadCourse, listCourses, getBest, preloadGraph } from './graph/index.js'
import { unlock, mute } from './sound.js'
const view = $('#view'),
  header = $('#head'),
  dialog = $('#modal')
let current = 0,
  stages = presets.slice(),
  dispose,
  generation = 0,
  page = 'home',
  waiting = false
const num = (n) => String(n).padStart(2, '0')
const flag = '<span class="fr" aria-label="French flag"></span>'
const slashes = '<i class="speedmarks"></i>'
const tabs = [
  ['home', 'Quick Race', 'Finish'],
  ['builder', 'Course Builder', 'Route'],
  ['garage', 'Garage', 'CarFront'],
]
function drawHeader() {
  header.innerHTML = `<button class="brand" data-go="home"><img src="/mark.svg" alt="">RELATE<span>RALLY</span></button>
    <nav>${tabs.map(([id, label, ic]) => `<button data-go="${id}" class="${id === page ? 'active' : ''}">${icon(ic, 19)}${label}</button>`).join('')}</nav>
    <div class="tools">${button('volume', prefs.sound ? 'Mute audio' : 'Enable audio', prefs.sound ? 'Volume2' : 'VolumeX')}${button('settings', 'Settings', 'Settings')}</div>`
  header.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => go(b.dataset.go)))
  $('#volume').onclick = () => {
    prefs.sound = !prefs.sound
    save()
    mute()
    drawHeader()
    notify(prefs.sound ? 'Sound on' : 'Sound off')
  }
  $('#settings').onclick = settings
}
function modal(title, content) {
  dialog.innerHTML = `<div class="panel"><div class="panel-head"><h2>${slashes}${esc(title)}</h2>${button('dismiss', 'Close', 'X')}</div>${content}</div>`
  $('#dismiss').onclick = () => dialog.close()
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close()
  }
  dialog.showModal()
}
function settings() {
  const options = [
    [
      'units',
      'Units',
      [
        ['km', 'Metric'],
        ['mi', 'Imperial'],
      ],
    ],
    [
      'camera',
      'Camera',
      [
        [0, 'Chase'],
        [1, 'Far'],
        [2, 'Hood'],
      ],
    ],
    [
      'quality',
      'Graphics',
      [
        ['auto', 'Auto'],
        ['low', 'Low'],
        ['high', 'High'],
      ],
    ],
    [
      'assist',
      'Steering assist',
      [
        [true, 'On'],
        [false, 'Off'],
      ],
    ],
    [
      'sound',
      'Engine sound',
      [
        [true, 'On'],
        [false, 'Off'],
      ],
    ],
  ]
  modal(
    'Settings',
    options
      .map(
        ([k, title, choices]) =>
          `<div class="rowopt"><span>${title}</span><div>${choices.map(([v, label]) => `<button data-key="${k}" data-val="${v}" aria-pressed="${prefs[k] === v}">${label}</button>`).join('')}</div></div>`,
      )
      .join('') +
      `
    <h3 class="controls-label">${icon('Keyboard')} Driving controls</h3>
    <div class="legend"><b>WASD / Arrows</b> Drive &amp; reverse<b>Space</b> Handbrake<b>C / R</b> Camera / Reset car<b>Esc / P</b> Pause</div>
    <p class="copy">On touchscreens, hold the steering arrows and pedals. Hold the brake at a standstill to reverse.</p>
    <p class="copy"><a href="/geo/credits.html" target="_blank" rel="noopener">Map credits</a> · <a href="/licenses.txt" target="_blank" rel="noopener">Third-party licenses</a></p>`,
  )
  dialog.querySelectorAll('[data-key]').forEach(
    (b) =>
      (b.onclick = () => {
        const { key, val } = b.dataset
        prefs[key] = options.find((o) => o[0] === key)[2].find(([v]) => String(v) === val)[0]
        b.parentNode.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b))
        save()
        mute()
        drawHeader()
        if (page === 'home') drawHome()
      }),
  )
}
function trackSVG(stage) {
  const path = stage.route
  if (!path) return ''
  const xs = path.map((p) => p[0] * Math.cos((path[0][1] * Math.PI) / 180)),
    ys = path.map((p) => -p[1])
  const minx = Math.min(...xs),
    miny = Math.min(...ys),
    dx = Math.max(...xs) - minx,
    dy = Math.max(...ys) - miny
  const f = Math.min(430 / dx, 170 / dy)
  const points = xs.map((x, i) => [
    (240 + (x - minx - dx / 2) * f).toFixed(1),
    (105 + (ys[i] - miny - dy / 2) * f).toFixed(1),
  ])
  const dot = (p, c) =>
    `<circle cx="${p[0]}" cy="${p[1]}" r="7" fill="${c}" stroke="#17181c" stroke-width="2"/>`
  return `<svg viewBox="0 0 480 210" class="diagram"><polyline fill="none" stroke="#fafafa" stroke-width="3" stroke-linejoin="round" points="${points.join(' ')}"/>${dot(points[0], '#57dfaf')}${dot(points.at(-1), '#ff3039')}</svg>`
}
async function fetchStage(s) {
  return presets.includes(s) ? defaultStage(s.id) : loadCourse(s.id)
}
function courseSummary({ match, network }) {
  if (!match || !network) return ''
  const profile = match.elevation[0].toUpperCase() + match.elevation.slice(1)
  const inferred = match.inferred ? ' · ' + percentage(match.inferred) + ' estimated' : ''
  return `<p class="copy" data-course-summary><strong>${esc(profile)} · ${esc(match.difficulty)} corners</strong>
    <br>${esc(surfaceSummary(match.surfaces) + inferred)}
    <br>Relate · ${esc(network.edges.toLocaleString())} road link${network.edges === 1 ? '' : 's'} · ${esc(network.candidates.toLocaleString())} route${network.candidates === 1 ? '' : 's'} scored</p>`
}
async function info() {
  const stage = stages[current]
  modal(stage.name, '<p class="copy">Loading stage…</p>')
  try {
    const [s, best] = await Promise.all([fetchStage(stage), getBest(stage.id)])
    if (!dialog.open || !s) return
    const metric = prefs.units === 'km'
    const climb = Math.round((s.route.at(-1)[2] - s.route[0][2]) * (metric ? 1 : 3.28084))
    modal(
      s.name,
      `<div class="topo">${trackSVG(s)}</div>
      <div class="stage-details"><span>${icon('Route')}${distance(stage.length)}</span><span>${icon('Mountain')}${climb > 0 ? '+' : ''}${climb} ${metric ? 'm' : 'ft'}</span><span>${icon('Road')}${esc(s.surface)}</span></div>
      ${courseSummary(s)}
      <div class="rowopt"><span>Personal best</span><b>${best ? clock(best) : 'No time yet'}</b></div>
      <p class="copy">${s.fictional ? 'Generated road · ' : ''}${esc(s.roadSource)} · ${esc(s.terrain.source)}${s.terrain.resolution ? ' (' + s.terrain.resolution + ' m grid)' : ''}${s.imagery ? ' · ' + esc(s.imagery.source) : ''} · <a href="/geo/credits.html" target="_blank" rel="noopener">Map credits</a></p>
      <button class="primary" id="infoRace">Start race ${icon('ChevronsRight')}</button>`,
    )
    $('#infoRace').onclick = () => {
      dialog.close()
      start()
    }
  } catch {
    dialog.close()
    notify('Stage unavailable. Try selecting another course.')
  }
}
function drawHome() {
  const stage = stages[current],
    known = presets.includes(stage)
  const first = Math.max(0, Math.min(current - 1, stages.length - 3))
  view.innerHTML = `<section class="home">
    <div class="art"></div>
    <div class="focus">
      <div class="location">${known ? flag : icon('MapPinned', 17)}${esc(known ? 'Alpes-Maritimes, France' : stage.fictional ? 'Generated course' : (stage.location || 'Custom course').slice(0, 38))}</div>
      <h1 class="${stage.name.length > 14 ? 'long' : ''}">${esc(stage.name)}</h1>
      <div class="stage-details"><span>${icon('Route')}${distance(stage.length)}</span><span>${icon('Road')}${esc(stage.surface)}</span><span>${icon('Sun', 22)}Dry</span></div>
      <div class="actions"><button class="primary" id="start">Start Race ${icon('ChevronsRight', 27, 3)}</button>${button('detail', 'Stage information', 'Map', 'square')}</div>
    </div>
    <div class="picker">
      <div class="strip">${slashes}<h3>Select stage</h3><span class="rule"></span>
        <span class="counter">${num(current + 1)} <em>/</em> <b>${num(stages.length)}</b></span>
        ${button('prev', 'Previous stage', 'ChevronLeft', 'step')}${button('next', 'Next stage', 'ChevronRight', 'step')}
      </div>
      <div class="cards">${stages
        .slice(first, first + 3)
        .map((s, i) => {
          const n = first + i
          return `<button class="stage" data-index="${n}" aria-pressed="${current === n}">
          <div class="photo photo${n % 3}"></div>
          <div class="number">SS ${num(n + 1)}</div>${current === n ? `<span class="checked">${icon('Check', 17, 3)}</span>` : ''}
          <div class="card-text"><strong>${esc(s.name)}</strong><small>${distance(s.length)} <i></i> <span class="surface">${esc(s.surface)}</span></small></div>
        </button>`
        })
        .join('')}
      <button class="new topo">${icon('Plus', 26)}<strong>Create course</strong></button></div>
    </div>
  </section>`
  $('#start').onclick = start
  $('#detail').onclick = info
  $('#prev').onclick = () => select(current - 1)
  $('#next').onclick = () => select(current + 1)
  $('.new').onclick = () => go('builder')
  view.querySelectorAll('[data-index]').forEach((el) => (el.onclick = () => select(+el.dataset.index)))
  if ($('.cards').scrollWidth > $('.cards').clientWidth) {
    const active = $('.stage[aria-pressed="true"]')
    $('.cards').scrollLeft = active.offsetLeft - $('.cards').offsetLeft
  }
}
function select(n) {
  current = (n + stages.length) % stages.length
  drawHome()
}
function loading(text) {
  view.innerHTML = `<div class="loading">${slashes}<h2>${esc(text)}</h2><progress></progress></div>`
}
async function updateCourses(selected) {
  const list = await listCourses()
  if (page !== 'home') return
  stages = [...presets, ...list]
  current = Math.max(
    0,
    stages.findIndex((s) => s.id === selected),
  )
  if (page === 'home') drawHome()
}
async function go(to, selected = stages[current]?.id) {
  const stamp = ++generation
  dispose?.()
  dispose = null
  page = to
  waiting = false
  document.body.className = to
  drawHeader()
  if (to === 'home') {
    drawHome()
    updateCourses(selected).catch(() => notify('Browser storage unavailable. Saved stages may be missing.'))
    return
  }
  loading(to === 'builder' ? 'Loading map' : 'Loading garage')
  try {
    if (to === 'builder') {
      const { mountBuilder } = await import('./builder.js')
      if (generation !== stamp) return
      view.replaceChildren()
      dispose = mountBuilder(view, (s) => go('home', s.id))
    } else {
      const { garage } = await import('./garage.js')
      if (generation !== stamp) return
      dispose = await garage(view, () => go('home'))
    }
  } catch (e) {
    console.error(e)
    if (stamp === generation) {
      go('home')
      notify(e.message)
    }
  }
}
async function start() {
  if (waiting || page !== 'home') return
  waiting = true
  const stamp = ++generation
  const stage = stages[current]
  page = 'race'
  document.body.className = 'race'
  unlock()
  loading('Preparing ' + stage.name)
  try {
    const [{ race }, course] = await Promise.all([import('./race.js'), fetchStage(stage), preloadGraph()])
    if (generation !== stamp) return
    if (!course) throw Error('Stage not found.')
    dispose = await race(view, course, () => go('home', stage.id), loading)
  } catch (e) {
    console.error(e)
    go('home')
    notify('Could not start race. ' + e.message)
  }
}
window.addEventListener('keydown', (e) => {
  if (dialog.open || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return
  if (e.key === 'Escape' && page !== 'race' && page !== 'home') {
    go('home')
    return
  }
  if (page !== 'home') return
  if (e.key === 'ArrowLeft') select(current - 1)
  if (e.key === 'ArrowRight') select(current + 1)
  if (e.key === 'Enter' && e.target === document.body) start()
})
go('home')
setTimeout(() => preloadGraph().catch(() => {}), 700)
