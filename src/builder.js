import { corrections } from './correction-control.js'
import { aerialControl } from './aerial-control.js'
import { bundled, withAerial } from './geo/aerial.js'
import { reverseRecipe } from './geo/pins.js'
import { goalNames } from './graph/goals.js'
import { compareRoutes } from './compare.js'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  createElement,
  Search,
  Bookmark,
  Route,
  SquareDashed,
  Pentagon,
  MapPin,
  ChevronRight,
  ChevronDown,
  Network,
  RotateCcw,
  Trash2,
  ArrowLeft,
  ArrowLeftRight,
  Crosshair,
  Plus,
  Minus,
  X,
  Undo2,
  Check,
  Layers,
  Flag,
  LoaderCircle,
} from 'lucide'
import { buildStage, turiniBounds } from './geo/index.js'
import { clipWays, localNetwork } from './geo/network.js'
import { turiniPresets as presets, turiniRoads } from './geo/presets.js'
import { courseFacts, reverseFacts, validateFacts } from './graph/facts.js'
import { openStage } from './graph/stage.js'
import { mountInspector } from './inspector.js'
import { courseGeo, Road } from './drive.js'
import { reverseSurfaces } from './graph/course.js'
import {
  listCourses,
  deleteCourse,
  saveCourse,
  loadCourse,
  preloadGraph,
  storageEstimate,
} from './graph/index.js'
import { distance as formatLength, esc, prefs, percentage, surfaceSummary } from './ui.js'
import { firstOpening, groundZones } from './geo/cover.js'
import { rings } from './geo/buildings.js'
import { NarrowRoad } from './geo/width.js'
import { openingLayers } from './geo/encounters.js'
import { calibrate } from './geo/references.js'
import { approach, compilePilot, reversePilot } from './geo/m70.js'
import { refineBuildings } from './geo/proximity.js'
import { summit } from './geo/summit-data.js'
import './builder.css'

const icon = (shape) => createElement(shape, { 'aria-hidden': true, width: 18, height: 18 }).outerHTML
const latLng = ([lng, lat]) => [lat, lng]
const ring = (bounds) => [
  bounds.getSouthWest(),
  bounds.getNorthWest(),
  bounds.getNorthEast(),
  bounds.getSouthEast(),
]
const localBounds = L.latLngBounds([turiniBounds[1], turiniBounds[0]], [turiniBounds[3], turiniBounds[2]])
const localPlaces = presets.map(({ name, route, ref }) => ({
  name,
  location: 'Alpes-Maritimes, France',
  detail: ref + ' · France',
  bounds: L.latLngBounds(route.map(latLng)).pad(0.085),
}))
const normalize = (text) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f’']/g, '')
    .toLowerCase()
const searches = new Map()
let lastRequest = 0

// Only send explicitly submitted names. Cache results and cap requests to
// Nominatim's public service at one per second across all open/closed editors.
async function geocode(term, signal) {
  if (searches.has(term)) return searches.get(term)
  if (Date.now() - lastRequest < 1050) throw new Error('Please wait a second before searching again.')
  lastRequest = Date.now()
  const params = new URLSearchParams({ q: term, format: 'jsonv2', limit: 5 })
  const response = await fetch('https://nominatim.openstreetmap.org/search?' + params, { signal })
  if (!response.ok) throw new Error('Place search unavailable. Try a local pass or draw on the map.')
  const matches = (await response.json()).map(({ lat, lon, name, display_name, boundingbox }) => {
    const center = L.latLng(+lat, +lon)
    const [south, north, west, east] = boundingbox.map(Number)
    let bounds = L.latLngBounds([south, west], [north, east])
    const diagonal = bounds.getSouthWest().distanceTo(bounds.getNorthEast())
    if (diagonal < 1200 || diagonal > 10000) bounds = center.toBounds(4000)
    const detail = display_name.split(', ').slice(1).join(', ')
    return { name: name || display_name.split(',')[0], location: detail, detail, bounds }
  })
  searches.set(term, matches)
  return matches
}

function installLayers(map, container, signal) {
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    noWrap: true,
    className: 'rrb-streets',
  })
  const aerial = L.layerGroup()
  // Keep the route above the backdrop even after toggling map layers.
  map.createPane('aerial').style.zIndex = '350'
  L.imageOverlay(import.meta.env.BASE_URL + 'geo/turini.jpg', localBounds, {
    pane: 'aerial',
    className: 'rrb-imagery',
    attribution: 'IGN LiDAR HD & BD ORTHO',
  }).addTo(aerial)
  // Draw the local road network beneath the highlighted mountain passes.
  const roads = L.polyline([], {
    pane: 'aerial',
    weight: 1.65,
    color: '#f2ebd9',
    opacity: 0.7,
    interactive: false,
  }).addTo(aerial)
  localNetwork().then(
    (ways) => {
      if (signal.aborted) return
      const boundary = ring(localBounds).map((p) => [p.lng, p.lat])
      roads.setLatLngs(clipWays(ways, boundary).map((way) => way.line.map(latLng)))
    },
    () => {
      // The bundled pass outlines still work if the larger network is offline.
    },
  )
  for (const road of Object.values(turiniRoads)) {
    const line = road.map(latLng)
    for (const [weight, color] of [
      [5, '#1b1919'],
      [2.5, '#ede9d8'],
    ]) {
      L.polyline(line, { pane: 'aerial', weight, color, opacity: 0.85, interactive: false }).addTo(aerial)
    }
  }
  for (const { route, ref } of presets) {
    const position = latLng(route[Math.round(route.length * 0.6)])
    L.marker(position, {
      zIndexOffset: -5000,
      icon: L.divIcon({ className: 'rrb-ref', html: ref, iconSize: [48, 18] }),
      interactive: false,
      keyboard: false,
    }).addTo(aerial)
  }

  const toggle = container.querySelector('[data-layer]')
  let satellite = true,
    privateArea = false
  function update() {
    const view = map.getBounds()
    toggle.hidden = privateArea || !view.intersects(localBounds)
    toggle.innerHTML = icon(Layers) + (satellite ? 'Streets' : 'Aerial')
    if (!privateArea && (!satellite || !localBounds.contains(view))) tiles.addTo(map)
    else tiles.remove()
    if (satellite || privateArea) aerial.addTo(map)
    else aerial.remove()
  }
  toggle.onclick = () => {
    satellite = !satellite
    update()
  }
  map.on('moveend', update)
  L.control
    .attribution({ prefix: false })
    .addTo(map)
    .addAttribution(
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>' +
        ' · <a href="' +
        import.meta.env.BASE_URL +
        'geo/credits.html" target="_blank" rel="noopener">Credits</a>',
    )
  L.control.scale({ imperial: false }).addTo(map)
  update()
  return (enabled) => {
    privateArea = enabled
    update()
  }
}

// The selected distance is always stored in metres. Converting the visible
// units never changes the route target.
const distanceLabel = (meters) => (prefs.units === 'km' ? meters / 1000 + ' km' : formatLength(meters))

const areaHint = () => 'Search or draw up to ' + (prefs.units === 'km' ? '15 × 15 km.' : '9.3 × 9.3 mi.')

const preferenceFields = [
  ['distance', 'Target distance', [0, ...Array.from({ length: 16 }, (_, i) => (i + 1) * 500)]],
  ['elevation', 'Elevation', ['any', 'flat', 'rolling', 'uphill', 'downhill']],
  ['surface', 'Surface', ['any', 'asphalt', 'gravel', 'dirt']],
  ['difficulty', 'Corner difficulty', ['any', 'easy', 'moderate', 'hard']],
]

function preferenceMarkup() {
  return preferenceFields
    .map(([key, title, values]) => {
      const options = values
        .map((value) => {
          const label =
            typeof value === 'string'
              ? value[0].toUpperCase() + value.slice(1)
              : value
                ? distanceLabel(value)
                : 'Any'
          return `<option value="${value}">${label}</option>`
        })
        .join('')
      return `<label>${title}
      <span><select data-${key} aria-label="${title}">${options}</select>${icon(ChevronDown)}</span>
    </label>`
    })
    .join('')
}

function drawRoute(layer, route) {
  layer.clearLayers()
  const coordinates = route.map(latLng)
  const bounds = L.latLngBounds(coordinates)
  for (const [weight, color] of [
    [9, '#131516'],
    [5, '#ff3438'],
  ]) {
    L.polyline(coordinates, { weight, color, opacity: 1, interactive: false }).addTo(layer)
  }
  for (const [point, text] of [
    [coordinates[0], 'Start'],
    [coordinates.at(-1), 'Finish'],
  ]) {
    const flip = point[1] > bounds.getCenter().lng
    L.marker(point, {
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        className: 'rrb-flag' + (flip ? ' rrb-flip' : ''),
        html: icon(Flag) + text,
        iconSize: [74, 27],
        iconAnchor: [flip ? 66 : 8, 32],
      }),
    }).addTo(layer)
  }
  return bounds
}

export function mountBuilder(root, onSelect) {
  root.innerHTML = `<div class="rrb">
    <div class="rrb-map">
      <div class="rrb-leaflet" aria-label="Course map"></div>
      <div class="rrb-tools">
        <button data-layer></button>
        <button data-center title="Center on selection" aria-label="Center on selection">${icon(Crosshair)}</button>
        <div><button data-in title="Zoom in" aria-label="Zoom in">${icon(Plus)}</button>
        <button data-out title="Zoom out" aria-label="Zoom out">${icon(Minus)}</button></div>
      </div>
    </div>
    <section class="rrb-panel">
      <div class="rrb-tabs"><button data-new>${icon(Route)} New course</button><button data-saved>${icon(Bookmark)} Saved <span></span></button></div>
      <div class="rrb-content">
        <div data-editor>
          <form class="rrb-search" role="search">
            <input aria-label="Search for a location" placeholder="Search for a place" autocomplete="off" maxlength="160">
            <button title="Search" aria-label="Search">${icon(Search)}</button>
            <div class="rrb-results" hidden></div>
          </form>
          <p class="rrb-privacy" data-privacy>Submitting a non-local name sends it to Nominatim. Street maps request visible OSM tiles. Outside Turini, road, optional landscape and terrain services receive the area and a margin of up to 350 m.</p>
          <div class="rrb-line"><h3>Draw area</h3><span data-size></span></div>
          <div class="rrb-pair">
            <button data-box>${icon(SquareDashed)} Box</button>
            <button data-polygon>${icon(Pentagon)} Polygon</button>
          </div>
          <p data-hint></p>
          <div class="rrb-drawing" hidden>
            <button data-cancel>${icon(X)} Cancel</button>
            <button data-undo>${icon(Undo2)} Undo</button>
            <button data-done>${icon(Check)} Finish</button>
          </div>
          <div data-options role="group" aria-label="Course preferences">
            <div class="rrb-pilot">
              <button data-argent>Try Camp d’Argent ${icon(ChevronRight)}</button>
              <button data-moulinet title="Choose a bridge and tunnel on the D2566">Try Moulinet crossings ${icon(ChevronRight)}</button>
              <button data-approach title="Choose the M70 approach area and climb preferences">Try M70 ascent ${icon(ChevronRight)}</button>
              <button data-pilot aria-pressed="false">Summit detail · Off</button>
              <button data-fit-toggle aria-pressed="false" title="Fit the driving line to fine Turini ground samples. This may change grades and times.">Fit Turini elevation · Off</button>
            </div>
            <div class="rrb-pin-actions"><button data-pins>Set route pins</button><button data-drop-pins hidden>Clear</button></div>
            <button data-import-drive>Import GPX or GeoJSON</button>
            <input hidden type="file" data-drive-file accept=".gpx,.geojson,.json">
            <div class="rrb-preferences">${preferenceMarkup()}</div>
            <details data-goals><summary>Route goals</summary>
              <p>Choose goals to compare routes. Unmapped stretches earn no bonus. Outlooks are checked after selection.</p>
              <div>${Object.entries(goalNames)
                .map(
                  ([key, label]) =>
                    '<button type="button" data-goal="' +
                    key +
                    '" aria-pressed="false">' +
                    label +
                    '</button>',
                )
                .join('')}</div>
            </details>
            <button data-compare aria-pressed="false">Compare routes · Off</button>
            <div class="rrb-fit"><p>Find the closest match in this area.</p>
              <button data-reset aria-label="Reset preferences">${icon(RotateCcw)} Reset</button>
            </div>
          </div>
        </div>
        <div data-progress hidden><div>${icon(LoaderCircle)} <span role="status"></span></div>
          <button data-abort>${icon(X)} Cancel</button></div>
        <section data-track-editor hidden></section>
        <section data-pin-editor hidden></section>
        <section data-comparison hidden>
          <div class="rrb-revise"><button data-return>${icon(ArrowLeft)} Edit course</button><h3 data-count></h3></div>
          <p data-search-budget></p>
          <div class="rrb-practice">
            <button type="button" data-practise aria-pressed="false">Practise similar bends</button>
            <p data-coach-match role="status"></p>
          </div>
          <div data-route-list role="group" aria-label="Route choices"></div>
          <p data-summary aria-live="polite"></p><div data-proof></div>
        </section>
        <div data-preview hidden>
          <div class="rrb-revise"><button data-back>${icon(ArrowLeft)} Edit course</button>
          <button data-reverse>${icon(ArrowLeftRight)} Reverse</button></div>
          <label>Course name<input maxlength="48" aria-label="Course name"></label>
          <div class="rrb-stats">
            <div><h3>Distance</h3><b></b></div><div><h3>Elevation</h3><b></b></div>
            <div><h3>Surface</h3><b></b></div><div><h3>Climb</h3><b></b></div>
            <div><h3>Turns</h3><b></b></div><div><h3>Difficulty</h3><b></b></div>
          </div>
          <p data-match hidden></p>
          <p data-fit-status hidden></p>
          <details class="rrb-aerial" data-aerial hidden>
            <summary>Roadside imagery · 0.5 m</summary>
            <p>IGN BD ORTHO · Tiles within 50 m of the route in the summit area. Scenery only.${bundled ? '' : ' The game host can see the tiles requested.'}</p>
            <p data-aerial-info></p>
            <label>Read limit <select data-aerial-limit>
              <option value="64">64 KiB</option><option value="256">256 KiB</option>
              <option value="768" selected>768 KiB</option>
            </select></label>
            <button data-aerial-toggle></button>
            <p data-aerial-status role="status"></p>
          </details>
          <section class="rrb-inspector" data-inspector aria-label="Section inspector"></section>
          <details class="rrb-corrections" data-corrections hidden></details>
          <div class="rrb-evidence" data-evidence hidden>
            <h3>Turini · Local evidence</h3>
            <p data-width></p>
            <p data-cover></p>
            <p data-proximity></p>
            <button data-landmark hidden></button>
            <small data-provenance></small>
          </div>
          <div class="rrb-attribution">
            <div data-network>${icon(Network)} <span></span></div>
            <p data-source></p><p data-storage></p>
          </div>
        </div>
        <div data-library hidden></div>
        <p class="rrb-error" role="alert" hidden></p>
        <button class="rrb-cta" data-widen hidden>Regenerate with a 2.4 m minimum</button>
      </div>
      <div class="rrb-footer">
        <button class="rrb-cta" data-build>Generate course ${icon(ChevronRight)}</button>
        <button class="rrb-cta" data-use-pins hidden>Apply route choices</button>
        <button class="rrb-cta" data-choose hidden></button>
        <button class="rrb-cta" data-save>Save &amp; select ${icon(ChevronRight)}</button>
      </div>
    </section>
  </div>`
  const $ = (selector) => root.querySelector('.rrb ' + selector)
  const el = (key) => $('[data-' + key + ']')
  const input = $('.rrb-search input')
  const nameInput = $('[data-preview] input')
  const results = $('.rrb-results')
  const container = $('.rrb-leaflet')
  const map = L.map(container, {
    attributionControl: false,
    zoomControl: false,
    minZoom: 3,
    maxZoom: 19,
    zoomSnap: 0.05,
    maxBounds: [
      [-85, -180],
      [85, 180],
    ],
    maxBoundsViscosity: 1,
    boxZoom: false,
  })
  const overlay = L.layerGroup().addTo(map)
  const lifetime = new AbortController()
  let selected = localPlaces[0],
    area = ring(selected.bounds),
    tool,
    vertices = [],
    drag,
    draft
  const bindCorrections = corrections(el('corrections'))
  let copyFrom
  let request, searchRequest, screen, profile, inspector, stopAerial

  const goalButtons = [...el('goals').querySelectorAll('button')]
  const activeGoals = () =>
    goalButtons.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.goal)
  for (const button of goalButtons)
    button.onclick = () => {
      button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'))
      refreshChoices()
    }
  let pins = null
  function setPins(next) {
    pins = next
    el('pins').textContent = next
      ? 'Edit route · ' + next.recipe.stops.length + ' stops · ' + next.recipe.excluded.length + ' excluded'
      : 'Set route pins'
    el('drop-pins').hidden = !next
  }
  el('import-drive').onclick = () => el('drive-file').click()
  el('drive-file').onchange = async () => {
    const file = el('drive-file').files[0]
    el('drive-file').value = ''
    if (!file) return
    request?.abort()
    request = new AbortController()
    const { signal } = request
    protectMap(true)
    show('progress')
    $('[data-progress] span').textContent = 'Preparing a private drive…'
    const cancel = (reason) => {
      edit()
      if (reason) message(reason)
    }
    try {
      const { trackEditor } = await import('./track-editor.js')
      signal.throwIfAborted()
      await trackEditor({
        root,
        map,
        overlay,
        fit,
        signal,
        file,
        show,
        cancel,
        finish: (next, polygon) => {
          selected = null
          input.value = ''
          area = polygon.map((p) => L.latLng(latLng(p)))
          setPins(next)
          edit()
        },
      })
    } catch (error) {
      if (!signal.aborted)
        cancel(
          file.size > 4 * 1024 * 1024
            ? 'Choose a file up to 4 MiB.'
            : 'Could not open this recording. Try another GPX or GeoJSON file.',
        )
    }
  }
  el('drop-pins').onclick = () => setPins(null)
  el('pins').onclick = async () => {
    request?.abort()
    request = new AbortController()
    const { signal } = request
    show('progress')
    $('[data-progress] span').textContent = 'Finding mapped roads…'
    try {
      const { pinEditor } = await import('./pin-editor.js')
      signal.throwIfAborted()
      await pinEditor(
        el('pin-editor'),
        map,
        overlay,
        area.map((p) => [p.lng, p.lat]),
        pins,
        signal,
        () => show('pin-editor'),
        (next) => {
          setPins(next)
          edit()
        },
      )
    } catch (error) {
      if (!signal.aborted) {
        edit()
        message(error.message)
      }
    }
  }
  const comparing = () => el('compare').getAttribute('aria-pressed') === 'true'
  function compare(enabled) {
    el('compare').setAttribute('aria-pressed', String(enabled))
    refreshChoices()
  }
  el('compare').onclick = () => compare(!comparing())
  const choices = [...$('.rrb-preferences').querySelectorAll('select')]
  function refreshChoices() {
    for (const field of choices) field.classList.toggle('selected', field.selectedIndex > 0)
    const count = activeGoals().length
    el('goals').querySelector('summary').textContent = count ? 'Route goals · ' + count : 'Route goals'
    el('compare').disabled = !!count
    el('compare').textContent = count
      ? 'Comparing routes for goals'
      : 'Compare routes · ' + (comparing() ? 'On' : 'Off')
    el('reset').disabled = !count && !comparing() && choices.every((field) => !field.selectedIndex)
  }
  function preferences() {
    return {
      ...(pins && { recipe: pins.recipe }),
      compare: comparing(),
      goals: activeGoals(),
      distance: Number(el('distance').value),
      elevation: el('elevation').value,
      surface: el('surface').value,
      difficulty: el('difficulty').value,
    }
  }
  function togglePilot(enabled) {
    el('pilot').setAttribute('aria-pressed', String(enabled))
    el('pilot').textContent = 'Summit detail · ' + (enabled ? 'On' : 'Off')
  }
  el('fit-toggle').onclick = () => {
    const button = el('fit-toggle')
    const active = button.getAttribute('aria-pressed') !== 'true'
    button.setAttribute('aria-pressed', String(active))
    button.textContent = 'Fit Turini elevation · ' + (active ? 'On' : 'Off')
  }
  el('pilot').onclick = () => togglePilot(el('pilot').getAttribute('aria-pressed') !== 'true')
  el('argent').onclick = () => example('Camp d’Argent · Ski lifts', [7.398, 43.9865, 7.408, 43.991])
  el('moulinet').onclick = () => example('D2566 · Route de Moulinet', [7.41, 43.9528, 7.416, 43.964])
  el('approach').onclick = () => example('M70 · Col de Turini', approach, true)
  function example(name, [w, s, e, n], pilot = false) {
    select({
      name,
      location: localPlaces[0].location,
      bounds: L.latLngBounds([s, w], [n, e]),
    })
    el('reset').click()
    el('surface').value = 'asphalt'
    el('elevation').value = 'uphill'
    refreshChoices()
    togglePilot(pilot)
  }
  el('options').onchange = refreshChoices
  el('reset').onclick = () => {
    for (const button of goalButtons) button.setAttribute('aria-pressed', 'false')
    el('goals').open = false
    compare(false)
    for (const field of choices) field.selectedIndex = 0
    refreshChoices()
  }
  refreshChoices()

  // The outer settings dialog may change units while the editor is open.
  const settings = document.querySelector('#modal')
  settings?.addEventListener(
    'close',
    () => {
      for (const option of el('distance').options) {
        if (+option.value) option.textContent = distanceLabel(+option.value)
      }
      if (screen === 'preview') preview()
      else if (screen === 'editor') {
        if (!tool) el('hint').textContent = areaHint()
        paint(tool ? vertices : area)
      }
    },
    { signal: lifetime.signal },
  )

  function message(text) {
    $('.rrb-error').hidden = !text
    $('.rrb-error').textContent = text || ''
    if (text) $('.rrb-error').scrollIntoView({ block: 'nearest' })
  }
  function actions() {
    el('build').hidden = screen !== 'editor' || !!tool
    el('save').hidden = screen !== 'preview'
    el('use-pins').hidden = screen !== 'pin-editor'
    el('choose').hidden = screen !== 'comparison'
    $('.rrb-footer').hidden =
      el('build').hidden && el('save').hidden && el('choose').hidden && el('use-pins').hidden
  }
  function show(next) {
    stopAerial?.()
    el('aerial').open = false
    inspector?.close()
    inspector = null
    el('widen').hidden = true
    screen = next
    actions()
    for (const key of [
      'editor',
      'progress',
      'track-editor',
      'pin-editor',
      'comparison',
      'preview',
      'library',
    ])
      el(key).hidden = key !== next
    el('saved').setAttribute('aria-pressed', next === 'library')
    el('new').setAttribute('aria-pressed', next !== 'library')
    results.hidden = true
    $('.rrb-content').scrollTop = 0
    message()
  }
  function mapPadding() {
    const panel = $('.rrb-panel')
    const left =
      getComputedStyle($('.rrb-map')).position === 'absolute' ? panel.offsetLeft + panel.offsetWidth + 34 : 24
    return {
      paddingTopLeft: [left, 43],
      paddingBottomRight: [left > 24 ? 112 : 68, 34],
      animate: false,
    }
  }
  function fit(bounds) {
    map.invalidateSize({ pan: false })
    map.fitBounds(bounds, { ...mapPadding(), maxZoom: 16 })
  }
  function refocus() {
    if (screen === 'preview') fit(L.latLngBounds(draft.route.map(latLng)))
    else fit(L.latLngBounds(area))
  }
  show('editor')
  refocus()
  const protectMap = installLayers(map, root, lifetime.signal)
  el('in').onclick = () => map.zoomIn()
  el('out').onclick = () => map.zoomOut()
  el('center').onclick = refocus
  let width = container.clientWidth
  const observer = new ResizeObserver(() => {
    map.invalidateSize()
    if (width !== container.clientWidth && !tool) refocus()
    width = container.clientWidth
  })
  observer.observe(container)

  function paint(points) {
    overlay.clearLayers()
    if (points.length > 1)
      L.polygon(points, {
        color: '#ff3f45',
        weight: 3,
        fillOpacity: 0.12,
        interactive: false,
        dashArray: tool ? '8 6' : null,
      }).addTo(overlay)
    for (const p of points)
      L.circleMarker(p, {
        radius: 5,
        color: '#ff3035',
        weight: 2,
        fillColor: '#fff',
        fillOpacity: 1,
        interactive: false,
      }).addTo(overlay)
    el('size').textContent = ''
    if (points.length > 1) {
      const b = L.latLngBounds(points)
      const width = b.getSouthWest().distanceTo(b.getSouthEast())
      const height = b.getSouthWest().distanceTo(b.getNorthWest())
      const unit = prefs.units === 'km' ? 1000 : 1609.344
      el('size').textContent =
        (width / unit).toFixed(1) + ' × ' + (height / unit).toFixed(1) + ' ' + prefs.units
    }
    el('undo').disabled = !vertices.length
    el('done').disabled = vertices.length < 3
  }
  function drawing(next) {
    tool = next
    drag = null
    vertices = []
    message()
    results.hidden = true
    const action = tool ? 'disable' : 'enable'
    for (const handler of [map.dragging, map.touchZoom, map.doubleClickZoom]) handler[action]()
    container.classList.toggle('rrb-draw', !!tool)
    for (const key of ['polygon', 'box']) el(key).setAttribute('aria-pressed', tool === key)
    $('.rrb-drawing').hidden = !tool
    el('options').hidden = !!tool
    actions()
    el('done').hidden = el('undo').hidden = tool !== 'polygon'
    el('hint').textContent =
      tool === 'box'
        ? 'Drag a box or tap two opposite corners.'
        : tool === 'polygon'
          ? 'Tap the boundary points, then finish the polygon.'
          : areaHint()
    paint(tool ? [] : area)
  }
  function complete(points) {
    if (points.length < 3) return
    setPins(null)
    area = points
    input.value = ''
    selected = null
    drawing(null)
    refocus()
    protectMap(false)
  }
  function select(place) {
    setPins(null)
    selected = place
    area = ring(place.bounds)
    input.value = place.name
    input.blur()
    drawing(null)
    refocus()
    protectMap(false)
  }
  el('box').onclick = () => drawing('box')
  el('polygon').onclick = () => drawing('polygon')
  el('cancel').onclick = () => drawing(null)
  el('undo').onclick = () => {
    vertices.pop()
    paint(vertices)
  }
  el('done').onclick = () => complete(vertices)

  const listen = (node, type, fn) => node.addEventListener(type, fn, { signal: lifetime.signal })
  // Finishing a shape expands the panel under the finger. Suppress the
  // synthetic tap so it cannot activate one of the newly exposed buttons.
  listen(container, 'touchstart', (e) => {
    if (tool && !e.target.closest('.leaflet-control')) e.preventDefault()
  })
  listen(container, 'pointerdown', (e) => {
    if (!tool || !e.isPrimary || e.button !== 0 || e.target.closest('.leaflet-control')) return
    container.setPointerCapture(e.pointerId)
    drag = { start: map.mouseEventToLatLng(e), pixel: map.mouseEventToContainerPoint(e) }
  })
  listen(container, 'pointermove', (e) => {
    if (!drag || !e.isPrimary || tool !== 'box') return
    paint(ring(L.latLngBounds(vertices[0] || drag.start, map.mouseEventToLatLng(e))))
  })
  listen(container, 'pointercancel', () => {
    drag = null
    if (tool) paint(vertices)
  })
  listen(container, 'pointerup', (e) => {
    if (!drag || !e.isPrimary || !tool) return
    const end = map.mouseEventToLatLng(e)
    const pixel = map.mouseEventToContainerPoint(e)
    const moved = drag.pixel.distanceTo(pixel) > 6
    const start = drag.start
    drag = null
    if (tool === 'box' && (moved || vertices.length)) {
      return complete(ring(L.latLngBounds(vertices[0] || start, end)))
    }
    if (vertices.length > 2 && map.latLngToContainerPoint(vertices[0]).distanceTo(pixel) <= 12)
      return complete(vertices)
    vertices.push(end)
    paint(vertices)
  })
  listen(document, 'keydown', (e) => {
    if (e.key === 'Escape') {
      if (screen === 'pin-editor' || screen === 'track-editor') {
        e.stopPropagation()
        edit()
        return
      }
      if (tool || !results.hidden) e.stopPropagation()
      searchRequest?.abort()
      results.hidden = true
      if (tool) drawing(null)
    }
    if (e.key === 'Enter' && tool === 'polygon' && e.target === container) complete(vertices)
  })
  drawing(null)
  input.value = selected.name

  function displayPlaces(places) {
    results.replaceChildren()
    for (const place of places) {
      const option = document.createElement('button')
      option.type = 'button'
      option.innerHTML =
        icon(MapPin) + '<span>' + esc(place.name) + '<small>' + esc(place.detail) + '</small></span>'
      option.onclick = () => select(place)
      results.append(option)
    }
    results.hidden = !places.length
  }
  function localMatches(term) {
    return localPlaces.filter((p) => normalize(p.name + ' ' + p.detail).includes(normalize(term)))
  }
  input.onfocus = () => {
    input.select()
    displayPlaces(localPlaces)
  }
  input.oninput = () => {
    searchRequest?.abort()
    message()
    displayPlaces(localMatches(input.value.trim()))
  }
  listen(document, 'pointerdown', (e) => {
    if (!e.target.closest('.rrb-search')) {
      searchRequest?.abort()
      results.hidden = true
    }
  })
  $('.rrb-search').onsubmit = async (e) => {
    e.preventDefault()
    const term = input.value.trim()
    if (!term) return displayPlaces(localPlaces)
    const local = localMatches(term)
    if (local.length === 1) return select(local[0])
    if (local.length > 1) return displayPlaces(local)
    searchRequest?.abort()
    searchRequest = new AbortController()
    const { signal } = searchRequest
    message()
    input.blur()
    results.hidden = false
    results.textContent = 'Searching…'
    const timeout = setTimeout(() => {
      if (signal.aborted) return
      searchRequest.abort()
      results.hidden = true
      message('Place search timed out. Choose a local pass or draw an area.')
    }, 12000)
    try {
      const matches = await geocode(term, signal)
      if (signal.aborted) return
      if (matches.length === 1) return select(matches[0])
      displayPlaces(matches)
      if (!matches.length) message('No places found. Try a nearby town or draw an area.')
    } catch (error) {
      if (signal.aborted) return
      results.hidden = true
      message(
        error instanceof TypeError
          ? 'Place search offline. Choose a local pass or draw an area.'
          : error.message,
      )
    } finally {
      clearTimeout(timeout)
    }
  }

  function edit() {
    if (screen === 'preview' && draft.recipe && draft.polygon) {
      area = draft.polygon.map(latLng).map((p) => L.latLng(p))
      selected = null
      input.value = ''
      setPins({ recipe: draft.recipe, ways: pins?.recipe === draft.recipe ? pins.ways : null })
    }
    request?.abort()
    show('editor')
    drawing(null)
    refocus()
    protectMap(!!pins?.recipe.recording)
  }
  el('return').onclick = el('abort').onclick = el('new').onclick = el('back').onclick = edit
  function compilePreview(course, geo, requested) {
    const graph = openStage({ ...course, points: geo.points })
    try {
      const road = new Road(graph, course.surface)
      return {
        ...graph.profile(),
        road,
        geo,
        geography: graph.geography,
        facts: course.facts,
        calls: graph.calls,
        context: graph.context,
        requested,
      }
    } finally {
      graph.close()
    }
  }
  function preview(resume = inspector?.state()) {
    inspector?.close()
    stopAerial?.()
    const current = draft
    const locked = () => current !== draft || screen !== 'preview' || el('save').disabled
    stopAerial = aerialControl(el('aerial'), draft, detail => {
      if (locked()) return
      const prior = inspector.state()
      draft = withAerial(draft, detail)
      profile = { ...profile, facts: draft.facts }
      preview(prior)
    }, locked)
    const { climb, turns } = profile
    el('fit-status').hidden = !draft.fit
    if (draft.fit) {
      const { reason, ranges, metrics } = draft.fit
      el('fit-status').textContent =
        reason ||
        'Elevation fitted · ' +
          metrics.turns +
          ' bends · ' +
          (100 * metrics.maxGrade).toFixed(1) +
          '% peak grade' +
          (ranges.some((r) => r.method === 'standard' || r.method === 'interpolated')
            ? ' · gaps use standard or interpolated heights'
            : '')
    }
    el('storage').textContent =
      (storageEstimate(draft) / 1048576).toFixed(1) +
      ' MiB of map data before compression and reuse. Saves stay on this device.'
    const height = prefs.units === 'km' ? Math.round(climb) + ' m' : Math.round(climb * 3.28084) + ' ft'
    const { network, match, preferences: wants } = draft
    const fields = [
      formatLength(draft.length),
      match.elevation,
      draft.surface,
      height,
      turns,
      match.difficulty,
    ]
    const missed = []
    if (wants.distance && Math.abs(draft.length - wants.distance) > wants.distance * 0.1)
      missed.push(distanceLabel(wants.distance))
    if (wants.elevation !== 'any' && wants.elevation !== match.elevation)
      missed.push(wants.elevation + ' terrain')
    if (wants.difficulty !== 'any' && wants.difficulty !== match.difficulty)
      missed.push(wants.difficulty + ' corners')
    const share = match.surfaces[wants.surface] || 0
    const specificSurface = wants.surface !== 'any'
    const notice = []
    if (draft.facts.structures?.length)
      notice.push(
        'Reviewed crossings · ' +
          draft.facts.structures.map((s) => s.kind).join(' and ') +
          '. Modeled approaches and interiors. Clearance unknown.',
      )
    if (draft.infrastructureWarning) notice.push(draft.infrastructureWarning)
    if (draft.facts.infrastructure?.length) {
      const all = draft.facts.infrastructure
      const held = all.filter((f) => f.reason).length
      notice.push(
        'Overture Base · ' +
          (all.length - held) +
          ' mapped roadside objects · ' +
          held +
          ' held for review. Heights are modeled.',
      )
    }
    if (draft.crossingWarnings?.length) notice.push(...draft.crossingWarnings)
    if (draft.recipe?.recording) {
      const info = draft.recipe.recording
      notice.push(
        'Private drive · ' +
          info.uncertain +
          ' of ' +
          info.samples +
          ' samples flagged in the original match. Saves include mapped roads, area and match counts. The recording is discarded.',
      )
    }
    if (draft.recipe)
      notice.push(
        draft.recipe.stops.length +
          ' ordered stops · ' +
          draft.recipe.excluded.length +
          ' excluded spans · ' +
          formatLength(draft.lockedMetres) +
          ' locked.',
      )
    if (draft.selection) {
      const { index, total, loss } = draft.selection
      notice.push(
        'Route ' +
          String.fromCharCode(65 + index) +
          ' of ' +
          total +
          ' · original planning cost ' +
          loss.toFixed(2) +
          (draft.facts.reversed ? ' · reversed.' : '.'),
      )
    }
    if (draft.geometryAssists?.minimumWidth) notice.push('Assisted width · narrow sections widened to 2.4 m.')
    if (missed.length) notice.push('Closest match for ' + new Intl.ListFormat('en').format(missed) + '.')
    if (specificSurface && !share) notice.push('No ' + wants.surface + ' on this route.')
    const coverage = profile.geography.coverage
    if (specificSurface && share && (coverage.unknown > 0 || coverage.estimated > 0)) {
      notice.push(
        'Surface estimates or unknown tags cover ' +
          formatLength(coverage.estimated + coverage.unknown) +
          '.',
      )
    }
    if (draft.surfaceSpans.length > 1 || (specificSurface && share))
      notice.push(surfaceSummary(match.surfaces))
    el('match').hidden = !notice.length
    el('match').classList.toggle('rrb-partial', missed.length > 0 || (specificSurface && share < 0.8))
    el('match').textContent = notice.join(' ')
    el('network').hidden = !network
    if (network) {
      $('[data-network] span').textContent =
        'Relate · ' +
        network.edges.toLocaleString() +
        (network.edges === 1 ? ' link' : ' links') +
        ' · ' +
        network.candidates.toLocaleString() +
        (network.candidates === 1 ? ' route scored' : ' routes scored')
      el('network').title = network.nodes.toLocaleString() + ' road nodes in the selected area'
    }
    $('.rrb-stats')
      .querySelectorAll('b')
      .forEach((item, i) => {
        item.textContent = fields[i]
      })
    const { geo, road } = profile
    const line = road.samples.map((p) => [geo.lon + p.x / geo.sx, geo.lat - p.z / geo.sz])
    fit(drawRoute(overlay, line))
    inspector = mountInspector(el('inspector'), map, draft, profile, mapPadding, resume)
    const lockEdits = busy => {
      el('save').disabled = el('reverse').disabled = busy
      el('aerial').inert = busy
    }
    lockEdits(false)
    bindCorrections(draft, inspector, () => !locked(), lockEdits, (next, cursor, check) => {
      const candidate = compilePreview(next, courseGeo(next), profile.requested)
      check(candidate)
      const at = road => {
        const p = road.at(cursor.m)
        return p.surface + ' · ' + (p.left + p.right).toFixed(1) + ' m'
      }
      const summary = at(profile.road) + ' → ' + at(candidate.road) + ' at ' + Math.round(cursor.m) + ' m.'
      profile = candidate
      draft = next
      preview(cursor)
      return summary
    }, request.signal, copyFrom?.copy === draft.id)
    const geography = profile.geography
    el('evidence').hidden = !profile.requested
    el('landmark').onclick = null
    if (!profile.requested) return
    el('landmark').hidden = true
    el('cover').textContent = el('proximity').textContent = el('provenance').textContent = ''
    if (!draft.pilot) {
      el('width').textContent = 'This route misses the mapped M70 approach. Using standard detail.'
      return
    }
    const { sections, landmarks, buildings } = geography
    const mapped = sections.filter((s) => s.width && !s.widthEvidence)
    const meters = mapped.reduce((total, s) => total + s.end - s.start, 0)
    el('width').textContent =
      'IGN BD TOPO · ' +
      summit.width +
      ' m mapped width over ' +
      formatLength(meters) +
      (sections.some(s => s.widthEvidence?.startsWith('material/player/')) ? ' · local width corrections' : meters < draft.length - 1 ? ' · standard width elsewhere' : '')
    const opening = firstOpening(sections)
    el('cover').textContent = opening
      ? 'LiDAR · estimated forest opening at ' + formatLength(opening.start)
      : 'No confirmed forest opening in this direction.'
    if (geography.proximity === 'footprint') {
      el('proximity').textContent =
        buildings.length + ' mapped building' + (buildings.length === 1 ? '' : 's') + ' within 100 m'
      for (const b of buildings) {
        if (b.id === landmarks[0]?.id) continue
        L.polygon(
          rings(b).map((r) => r.map(latLng)),
          { color: '#fff', weight: 1, fillOpacity: 0.35 },
        )
          .bindTooltip((b.edited ? 'Locally moved · ' : 'IGN building · ') + Math.round(Math.min(...b.distances)) + ' m from centreline')
          .addTo(overlay)
      }
    } else {
      el('proximity').textContent = 'Building distances unavailable. Using footprint corners.'
    }
    const place = landmarks[0]
    if (!place) return
    const feature = buildings.find((b) => b.id === place.id)
    const marker = L.polygon(
      rings(feature).map((r) => r.map(latLng)),
      {
        color: '#ffd466',
        weight: 3,
        fillOpacity: 0.65,
      },
    ).addTo(overlay)
    const closest = Number.isFinite(place.distanceM)
      ? ' · ' + Math.round(place.distanceM) + ' m from centreline at closest'
      : ''
    marker.bindTooltip(
      (feature.edited ? 'Locally moved · ' : '') + landmarks
        .filter((p) => p.id === feature.id)
        .map((p) => esc(p.name))
        .join(' · '),
    )
    const button = el('landmark')
    const name = place.id === 'BATIMENT0000000328055978' ? 'Les Chamois' : place.name
    const approaches = feature.approaches ?? []
    let next = 0
    function label() {
      const pass = approaches[next]
      const start = pass ? pass.start * draft.facts.length : place.start
      const end = pass ? pass.end * draft.facts.length : place.end
      const count = approaches.length > 1 ? ' · pass ' + (next + 1) + '/' + approaches.length : ''
      button.textContent = 'Locate ' + name + count + ' · ' + formatLength(start) + '–' + formatLength(end)
    }
    button.hidden = false
    label()
    button.onclick = () => {
      const pass = approaches[next]
      if (pass) {
        inspector.seek(pass.closest * draft.facts.length)
        next = (next + 1) % approaches.length
        label()
      } else {
        // Older saves locate the business by its point or nearby sections.
        const station = draft.facts.stations.find((s) => s.building === feature.id && s.place === place.place)
        inspector.seek(station ? station.at * draft.facts.length : (place.start + place.end) / 2)
      }
      fit(marker.getBounds())
    }
    el('provenance').textContent =
      place.name +
      closest +
      ' · IGN footprint ' +
      place.id +
      ' · Overture Places / Meta · ' +
      geography.sourceDate
  }
  el('reverse').onclick = () => {
    const prior = inspector.state()
    const match = { ...draft.match, climb: draft.match.descent, descent: draft.match.climb }
    match.elevation = { uphill: 'downhill', downhill: 'uphill' }[match.elevation] || match.elevation
    const candidate = {
      ...draft,
      route: draft.route.toReversed(),
      ...(draft.recipe && { recipe: reverseRecipe(draft.recipe) }),
      match,
      pilot: draft.pilot && reversePilot(draft.pilot),
      facts: reverseFacts(draft.facts),
      surfaceSpans: reverseSurfaces(draft.surfaceSpans),
    }
    try {
      const next = compilePreview(candidate, courseGeo(candidate), profile.requested)
      draft = candidate
      profile = next
      preview({ ...prior, m: draft.length - prior.m })
    } catch (error) {
      message(error.message)
    }
  }
  const newId = () =>
    'custom-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), (x) => x.toString(36)).join('')
  el('build').onclick = () => generate(false)
  el('widen').onclick = () => generate(true)
  async function generate(widen) {
    if (input.value.trim() && input.value.trim() !== selected?.name) {
      $('.rrb-search').requestSubmit()
      return
    }
    show('progress')
    request = new AbortController()
    const { signal } = request
    const onProgress = (text) => {
      if (!signal.aborted) $('[data-progress] span').textContent = text
    }
    onProgress('Finding roads…')
    const polygon = area.map((p) => [p.lng, p.lat])
    try {
      const { alternatives, ...primary } = await buildStage(polygon, {
        signal,
        onProgress,
        preferences: preferences(),
        pinWays: pins?.ways,
      })
      if (signal.aborted) return
      const options = [primary, ...(alternatives ?? []).map((route) => ({ ...primary, ...route }))]
      if (el('fit-toggle').getAttribute('aria-pressed') === 'true') {
        const { refineOption } = await import('./geo/refinement.js')
        for (let i = 0; i < options.length; i++) {
          onProgress('Fitting elevations · ' + (i + 1) + ' of ' + options.length)
          options[i] = await refineOption(options[i], signal)
          if (signal.aborted) return
        }
      }
      if (primary.pack) {
        const { prepareStructures } = await import('./geo/structures.js')
        for (let i = 0; i < options.length; i++) {
          options[i] = await prepareStructures(options[i])
          if (signal.aborted) return
        }
      }
      let data = options[0]
      if (alternatives) {
        show('comparison')
        data = await compareRoutes($('.rrb-panel'), overlay, fit, options, signal)
        if (!data || signal.aborted) return
        show('progress')
      }
      const location =
        selected?.location || (localBounds.contains(L.latLngBounds(area)) ? localPlaces[0].location : '')
      const name = (selected?.name || data.name || 'Custom course').slice(0, 48)
      const id = newId()
      onProgress('Building the stage in Relate…')
      await preloadGraph()
      if (signal.aborted) return
      const geo = courseGeo(data)
      if (data.fitIndices) {
        geo.sampleIndices = data.fitIndices
        delete data.fitIndices
      }
      calibrate(data, geo)
      const requested = el('pilot').getAttribute('aria-pressed') === 'true'
      let pilot =
        requested && data.pack?.coverage.summit !== 'unavailable' ? compilePilot(data, geo, summit) : null
      if (pilot && summit.buildings?.length) {
        onProgress('Measuring nearby buildings…')
        pilot = await refineBuildings(pilot, geo, summit.buildings, signal, undefined, data.terrain, [
          ...(summit.layers ?? []),
          ...openingLayers(
            geo,
            groundZones(pilot).filter((z) => !z.level),
          ),
        ])
        if (signal.aborted) return
        onProgress('Building the stage in Relate…')
      }
      if (widen && data.linear?.visits.some((v) => v.carriageway < 2.4))
        data.geometryAssists = { minimumWidth: 2.4 }
      const facts = courseFacts({ ...data, id }, geo, pilot)
      if (data.pack) {
        const { attachRoadside } = await import('./geo/roadside.js')
        await attachRoadside(data, geo, facts, signal)
        if (signal.aborted) return
      }
      // Only the direction-aware fact set should retain worker intervals.
      if (pilot) {
        delete pilot.spatial
        delete pilot.branches
      }
      delete data.branches
      delete data.ways
      delete data.visits
      delete data.materialRows
      delete data.surfaceClaims
      delete data.structures
      delete data.structureMetrics
      delete data.linear
      const candidate = {
        ...data,
        name,
        location,
        id,
        polygon,
        length: facts.length,
        facts,
        ...(pilot && { pilot }),
      }
      profile = compilePreview(candidate, geo, requested)
      draft = candidate
      nameInput.value = name
      const source = draft.fictional ? 'Simulated road · No mapped route available' : draft.roadSource
      el('source').textContent = [
        source,
        draft.terrain.source + (draft.terrain.resolution ? ' (' + draft.terrain.resolution + ' m grid)' : ''),
        draft.imagery?.source,
        data.pack?.coverage.image === 'unavailable' ? 'Aerial layer unavailable · standard scenery' : '',
        requested && data.pack?.coverage.summit === 'partial'
          ? 'Partial summit coverage · standard scenery outside'
          : '',
        draft.match.inferred > 0
          ? 'Surface estimated for ' + percentage(draft.match.inferred) + ' of route'
          : '',
      ]
        .filter(Boolean)
        .join(' · ')
      el('save').disabled = false
      show('preview')
      preview()
    } catch (error) {
      if (signal.aborted) return
      edit()
      if (error instanceof NarrowRoad) el('widen').hidden = false
      message(error.message)
      if (!el('widen').hidden) el('widen').scrollIntoView({ block: 'nearest' })
    }
  }
  el('save').onclick = async () => {
    draft.name = nameInput.value.trim()
    if (!draft.name) {
      message('Give this course a name before saving.')
      nameInput.focus()
      return
    }
    const course = {
      ...draft,
      context: profile.context,
      route: draft.route.slice(),
      inspectedAt: inspector.state().m,
    }
    const active = request.signal
    stopAerial?.()
    el('reverse').disabled = el('save').disabled = true
    el('save').textContent = 'Saving…'
    try {
      const carry = copyFrom?.copy === course.id && el('fix-best').checked ? copyFrom : null
      const saved = await saveCourse(course, carry)
      if (!active.aborted && screen === 'preview' && draft.id === course.id) onSelect(saved)
    } catch (error) {
      if (active.aborted || lifetime.signal.aborted) return
      preview()
      message(
        error.name === 'QuotaExceededError'
          ? 'Storage is full. Delete an unused saved course or free device storage, then retry. Previous saves are unchanged.'
          : error.message?.startsWith('Close older')
            ? error.message
            : 'Could not save this course. Check that site storage is enabled and has free space.',
      )
    } finally {
      if (!lifetime.signal.aborted) {
        el('reverse').disabled = el('save').disabled = false
        el('save').innerHTML = 'Save &amp; select ' + icon(ChevronRight)
      }
    }
  }

  async function library() {
    try {
      const saved = await listCourses()
      if (lifetime.signal.aborted) return
      $('[data-saved] span').textContent = saved.length
      if (screen !== 'library') return
      el('library').innerHTML = saved.length ? '' : '<p>Save a course to race it again in this browser.</p>'
      for (const entry of saved) {
        const row = document.createElement('div')
        row.className = 'rrb-entry'
        const select = document.createElement('button')
        select.innerHTML =
          icon(Flag) +
          '<span>' +
          esc(entry.name) +
          '<small>' +
          esc(formatLength(entry.length)) +
          ' · ' +
          esc(entry.surface) +
          '</small></span>' +
          icon(ChevronRight)
        select.onclick = async () => {
          select.disabled = true
          try {
            const course = await loadCourse(entry.id)
            if (lifetime.signal.aborted || screen !== 'library') return
            if (!course) throw new Error()
            onSelect(course)
          } catch {
            if (lifetime.signal.aborted) return
            message('This course is unavailable.')
            select.disabled = false
          }
        }
        const remove = document.createElement('button')
        remove.setAttribute('aria-label', 'Delete ' + entry.name)
        remove.innerHTML = icon(Trash2)
        remove.onclick = () => {
          row.innerHTML =
            '<p>Delete ' +
            esc(entry.name) +
            ' and its best time?</p><button>Cancel</button><button>Delete</button>'
          row.children[1].onclick = library
          row.children[2].onclick = async () => {
            try {
              await deleteCourse(entry.id)
              await library()
            } catch {
              if (!lifetime.signal.aborted) message('Could not delete this course.')
            }
          }
        }
        const inspect = document.createElement('button')
        inspect.dataset.inspect = ''
        inspect.textContent = 'Inspect'
        inspect.setAttribute('aria-label', 'Inspect ' + entry.name)
        inspect.onclick = async () => {
          request?.abort()
          request = new AbortController()
          const { signal } = request
          try {
            const [course] = await Promise.all([loadCourse(entry.id), preloadGraph()])
            if (signal.aborted || screen !== 'library') return
            if (!course) throw new Error('Saved stage unavailable.')
            const geo = courseGeo(course)
            const id = newId()
            const surfaceSpans = course.surfaceSpans?.length
              ? course.surfaceSpans
              : [{ surface: course.surface, end: 1 }]
            if (course.facts) validateFacts(course.facts, course.id, course.length, surfaceSpans)
            const facts = course.facts
              ? { ...course.facts, revision: id }
              : courseFacts({ ...course, id, surfaceSpans }, geo, course.pilot)
            const copy = {
              ...course,
              id,
              name: (course.name + ' copy').slice(0, 48),
              surfaceSpans,
              preferences: course.preferences ?? { elevation: 'any', difficulty: 'any', surface: 'any' },
              match: course.match ?? {
                elevation: 'unknown',
                difficulty: 'unknown',
                surfaces: { [course.surface]: 1 },
              },
              facts,
              length: facts.length,
            }
            profile = compilePreview(copy, geo, !!copy.pilot)
            if (copy.recipe?.recording) protectMap(true)
            copyFrom = course.manifest && { id: course.id, copy: id, physics: course.manifest.physics }
            draft = copy
            nameInput.value = copy.name
            el('source').textContent = [copy.roadSource, copy.terrain.source, copy.imagery?.source]
              .filter(Boolean)
              .join(' · ')
            show('preview')
            preview({ m: copy.inspectedAt ?? 0 })
          } catch (error) {
            if (!signal.aborted) message(error.message)
          }
        }
        row.append(select, inspect, remove)
        el('library').append(row)
      }
    } catch {
      if (!lifetime.signal.aborted && screen === 'library') message('Check that browser storage is enabled.')
    }
  }
  el('saved').onclick = () => {
    request?.abort()
    drawing(null)
    show('library')
    library()
  }
  library()

  return () => {
    request?.abort()
    searchRequest?.abort()
    inspector?.close()
    stopAerial?.()
    lifetime.abort()
    observer.disconnect()
    map.remove()
  }
}
