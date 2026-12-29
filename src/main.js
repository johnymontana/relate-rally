import '@fontsource/barlow-condensed/latin-800-italic.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow/latin-500.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow/latin-700.css'
import '@fontsource/barlow/latin-800-italic.css'
import '@fontsource/barlow/latin-900-italic.css'
import './style.css'
import { openSettings } from './settings.js'
import { setupOffline, installButton } from './install.js'
import { setupAnalytics } from './analytics.js'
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
  liveries,
} from './ui.js'
import { credits } from './geo/releases.js'
import { presets, defaultStage } from './geo/index.js'
import { loadCourse, listCourses, record, preloadGraph } from './graph/index.js'
import { rulesetKey, setupKey } from './graph/revision.js'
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
    <nav>${tabs.map(([id, label, ic]) => `<button data-go="${id}" aria-label="${label}" class="${id === page ? 'active' : ''}">${icon(ic, 19)}${label}</button>`).join('')}</nav>
    <div class="tools">${button('volume', prefs.sound ? 'Mute audio' : 'Enable audio', prefs.sound ? 'Volume2' : 'VolumeX')}${button('settings', 'Settings', 'Settings')}</div>`
  installButton(header.querySelector('.tools'), modal)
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
  openSettings(() => {
    mute()
    drawHeader()
    if (page === 'home') drawHome()
  })
}
const surfaceLabel = (s) => s.id === 'pikes' ? 'Snow & ice' : esc(s.surface)
const altitude = (m) => prefs.units === 'km' ? Math.round(m) + ' m' : Math.round(m * 3.28084) + ' ft'

function climbProfile(stage) {
  const route = stage.route, start = route[0][2], finish = route.at(-1)[2]
  const points = route.map((p, i) => [
    (213 + 239 * i / (route.length - 1)).toFixed(1),
    (158 - 100 * (p[2] - start) / (finish - start)).toFixed(1),
  ])
  return `<g font-family="Barlow" font-size="15" font-weight="700" fill="#fff">
    <text x="213" y="34" letter-spacing="2">ASCENT</text>
    <text x="452" y="42" text-anchor="end">${altitude(finish)}</text>
    <text x="213" y="185">${altitude(start)}</text>
    <path d="M213 58H452V158H213" fill="none" stroke="#ffffff45" stroke-dasharray="3 4"/>
    <polygon points="${points.join(' ')} 452,158" fill="#61dcff22"/>
    <polyline points="${points.join(' ')}" stroke="white" stroke-width="2.5" fill="none"/>
  </g>`
}

function trackSVG(stage) {
  const winter = stage.id === 'pikes'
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
    ((winter ? 111 : 240) + (x - minx - dx / 2) * f).toFixed(1),
    (105 + (ys[i] - miny - dy / 2) * f).toFixed(1),
  ])
  const dot = (p, c) =>
    `<circle cx="${p[0]}" cy="${p[1]}" r="7" fill="${c}" stroke="#17181c" stroke-width="2"/>`
  let background = ''
  if (stage.city) {
    const { canvas, left, top, stage: frame } = stage.city
    const scale = f / frame.sz
    const scaleX = f * Math.cos((path[0][1] * Math.PI) / 180) / frame.sx
    const x = Number(points[0][0]) + left * scaleX
    const y = Number(points[0][1]) + top * scale
    background = `<image href="${canvas.toDataURL()}" x="${x}" y="${y}" preserveAspectRatio="none" width="${canvas.width * scaleX}" height="${canvas.height * scale}"/>`
  }
  let overlay = ''
  if (winter) {
    const lengths = stage.surfaceSpans.map(({ end }, i, all) => end - (all[i - 1]?.end ?? 0))
    overlay = `<polyline points="${points.join(' ')}" fill="none" stroke="#58dbff" stroke-width="4"
      pathLength="1" stroke-dasharray="0 ${lengths.join(' ')}"/>${climbProfile(stage)}`
  }
  return `<svg viewBox="0 0 480 210" class="diagram">${background}<polyline fill="none" stroke="#fafafa" stroke-width="3" stroke-linejoin="round" points="${points.join(' ')}"/>${overlay}${dot(points[0], '#57dfaf')}${dot(points.at(-1), '#ff3039')}</svg>`
}
async function fetchStage(s) {
  if (!presets.includes(s)) return loadCourse(s.id)
  const course = await defaultStage(s.id)
  if (s.id === 'malmo') {
    const { harbourMap } = await import('./geo/harbour.js')
    course.city = await harbourMap()
  }
  return course
}
function courseSummary({ match, network }) {
  if (!match || !network) return ''
  const profile = match.elevation[0].toUpperCase() + match.elevation.slice(1)
  const inferred = match.inferred ? ' · ' + percentage(match.inferred) + ' estimated' : ''
  return `<p class="copy" data-course-summary><strong>${esc(profile)} · ${esc(match.difficulty)} corners</strong>
    <br>${esc(surfaceSummary(match.surfaces) + inferred)}
    <br>Relate · ${esc(network.edges.toLocaleString())} road link${network.edges === 1 ? '' : 's'} · ${esc(network.candidates.toLocaleString())} route${network.candidates === 1 ? '' : 's'} scored</p>`
}
function summitSummary(pilot) {
  if (!pilot) return ''
  const hotel = pilot.buildings?.find((b) => b.place)
  const details = ['Turini pilot', 'M70 width from IGN BD TOPO']
  if (hotel) {
    details.push('Les Chamois', 'Overture Places / Meta')
    if (hotel.distances?.length)
      details.push(Math.round(Math.min(...hotel.distances)) + ' m from centreline at closest')
  }
  return '<p class="copy" data-summit>' + details.join(' · ') + '</p>'
}

function bestRows(best, alternate) {
  const rules = prefs.handlingV2 ? 'Revised' : 'Classic'
  const other = prefs.handlingV2 ? 'Classic' : 'Revised'
  const setup = best?.setup
  const matching = best?.bySetup?.[setupKey(prefs)]
  const aids = setup && [
    '#' + liveries[setup.livery]?.number,
    setup.manual ? 'Manual' : 'Automatic',
    'Guidance ' + setup.assist,
    setup.counter && 'Countersteer',
    setup.abs && 'ABS',
    setup.tc && 'TC',
  ].filter(Boolean).join(' · ')
  return `<div class="rowopt"><span>Personal best · ${rules}</span><b>${best ? clock(best.seconds) : 'No time yet'}</b></div>
    ${setup ? '<p class="copy">' + (setup.mixed ? 'Mixed setup · finished with ' : '') + esc(aids) + '</p>' : ''}
    ${best ? '<p class="copy">Current car, aids and gearbox · ' + (matching ? clock(matching) : 'No time yet') + '</p>' : ''}
    ${alternate ? '<p class="copy">' + other + ' personal best · ' + clock(alternate.seconds) + '</p>' : ''}`
}

async function info() {
  const stage = stages[current]
  modal(stage.name, '<p class="copy">Loading stage…</p>')
  try {
    // Resolve both records afresh on every open, including after a ruleset change.
    const base = stage.comparison ?? stage.id
    const [s, best, alternate] = await Promise.all([
      fetchStage(stage),
      record(rulesetKey(base, prefs)),
      record(rulesetKey(base, { handlingV2: !prefs.handlingV2 })),
    ])
    if (!dialog.open || !s) return
    const winter = s.id === 'pikes'
    const arctic = liveries.findIndex(car => car.file === 'arctic')
    const metric = prefs.units === 'km'
    const climb = Math.round((s.route.at(-1)[2] - s.route[0][2]) * (metric ? 1 : 3.28084))
    modal(
      s.name,
      `<div class="topo">${trackSVG(s)}</div>
      <div class="stage-details"><span>${icon('Route')}${distance(stage.length)}</span><span>${icon('Mountain')}${climb > 0 ? '+' : ''}${climb} ${metric ? 'm' : 'ft'}</span><span>${icon('Road')}${surfaceLabel(s)}</span></div>
      ${s.id === 'malmo' ? '<p class="copy">Start by Malmö Centralstation on Skeppsbron. Turn past Malmö Live, pass Story Hotel and the Neo4j office, then cross Klaffbron towards Turning Torso. Closed stage including a transit-only bridge.</p>' : ''}
      ${winter ? `<p class="copy">Climb Pikes Peak Highway past Glen Cove and Devil’s Playground in a winter edition of the Colorado hill climb. <strong class="ice-key">Blue</strong> marks ice. Brake early, before leaving the packed snow.</p>
      <div class="rowopt"><span>R1 Arctic · Studded tyres</span><button id="fit-arctic" ${prefs.livery === arctic ? 'disabled' : ''}>${prefs.livery === arctic ? 'Equipped' : 'Equip #46'}</button></div>` : ''}
      ${courseSummary(s)}
      ${summitSummary(s.pilot)}
      ${s.facts?.ledger ? `<details class="copy" data-ledger><summary>Sources and permissions</summary>
        ${[s.facts.ledger.pack,...credits(s.facts.ledger)].filter(Boolean).map(row=>'<p>'+esc(row)+'</p>').join('')}</details>` : ''}
      <div data-bests>${bestRows(best, alternate)}</div>
      <p class="copy">${s.fictional ? 'Generated road · ' : ''}${esc(s.roadSource)} · ${esc(s.terrain.source)}${s.terrain.resolution ? ' (' + s.terrain.resolution + ' m grid)' : ''}${s.imagery ? ' · ' + esc(s.imagery.source) : ''} · <a href="${s.id === 'malmo' ? '/malmo/credits.html' : winter ? '/pikes/credits.html' : '/geo/credits.html'}" target="_blank" rel="noopener">Map credits</a></p>
      <button class="primary" id="infoRace">Start race ${icon('ChevronsRight')}</button>`,
    )
    if (winter) $('#fit-arctic').onclick = (event) => {
      prefs.livery = arctic
      save()
      event.currentTarget.textContent = 'Equipped'
      event.currentTarget.disabled = true
      $('[data-bests]').innerHTML = bestRows(best, alternate)
    }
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
    known = presets.includes(stage),
    harbour = stage.id === 'malmo',
    winter = stage.id === 'pikes'
  const first = Math.max(0, Math.min(current - 1, stages.length - 3))
  view.innerHTML = `<section class="home">
    <div class="art${harbour ? ' harbour' : winter ? ' pikes' : ''}"></div>
    <div class="focus">
      <div class="location">${harbour ? '<span class="se" aria-label="Swedish flag"></span>' : winter ? '<span class="usa" aria-label="US flag"></span>' : known ? flag : icon('MapPinned', 17)}${esc(known ? stage.location ?? 'Alpes-Maritimes, France' : stage.fictional ? 'Generated course' : (stage.location || 'Custom course').slice(0, 38))}</div>
      <h1 class="${stage.name.length > 14 ? 'long' : ''}">${esc(stage.name)}</h1>
      <div class="stage-details"><span>${icon('Route')}${distance(stage.length)}</span><span>${icon(winter ? 'Snowflake' : 'Road')}${surfaceLabel(stage)}</span><span>${winter ? icon('Mountain', 22) + 'Hill climb' : icon('Sun', 22) + 'Dry'}</span></div>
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
          <div class="photo photo${s.id === 'malmo' ? 'Harbour' : s.id === 'pikes' ? 'Pikes' : (n - 2) % 3}"></div>
          <div class="number">SS ${num(n + 1)}</div>${current === n ? `<span class="checked">${icon('Check', 17, 3)}</span>` : ''}
          <div class="card-text"><strong>${esc(s.name)}</strong><small>${distance(s.length)} <i></i> <span class="surface">${surfaceLabel(s)}</span></small></div>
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
  const list = await listCourses(prefs)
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
setupOffline()
setupAnalytics()
go('home')
setTimeout(() => preloadGraph().catch(() => {}), 700)
