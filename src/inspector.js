import { imageBudget } from './terrain-color.js'
import { report } from './geo/providers.js'
import { nearbyInfrastructure } from './geo/infrastructure.js'
import { safetyPlan } from './geo/safety.js'
import { earth } from './geo/ground.js'
import { supportText } from './geo/support.js'
import { goalLabel } from './goal-labels.js'
import { drivingGoals, goalNames, outlookGoal } from './graph/goals.js'
import { hintAt } from './graph/context.js'
import { occupancy } from './geo/occupancy.js'
import { sourceAt } from './geo/references.js'
import { credits } from './geo/releases.js'
import L from 'leaflet'
import { createElement, Play, Pause, Video, ChevronRight, ChevronLeft } from 'lucide'
import { prefs } from './ui.js'
import { inspectAt, mapVisits } from './inspection.js'
import './inspector.css'

const icon = (shape) => createElement(shape, { width: 16, height: 16, 'aria-hidden': true }).outerHTML
const unit = (m, digits = 0) =>
  prefs.units === 'km' ? m.toFixed(digits) + ' m' : (m * 3.28084).toFixed(digits) + ' ft'

export function mountInspector(root, map, course, profile, mapPadding, resume = {}) {
  const { road, geo, facts } = profile
  const { samples, length, geography } = road
  const { sections, surfaces, landmarks } = geography
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || !prefs.motion
  const marker = L.circleMarker([geo.lat, geo.lon], {
    color: '#12171e',
    fillColor: '#61f3cc',
    fillOpacity: 1,
    radius: 7,
    weight: 3,
    interactive: false,
  }).addTo(map)
  const highlight = L.polyline([], { color: '#61f3cc', weight: 6, interactive: false }).addTo(map)
  const xy = (p) => [geo.lat - p.z / geo.sz, geo.lon + p.x / geo.sx]
  const get = (key) => root.querySelector('[data-' + key + ']')
  const set = (key, value) => {
    get(key).textContent = value
  }
  const floor = Math.min(...samples.map((p) => p.y))
  const scale = 46 / Math.max(1, Math.max(...samples.map((p) => p.y)) - floor)
  const points = samples
    .map((p) => ((300 * p.d) / length).toFixed(3) + ',' + (51 - (p.y - floor) * scale).toFixed(2))
    .join(' ')
  root.innerHTML = `
    <div class="rrb-station"><h3>Section <span data-visit></span></h3><output data-station></output></div>
    <div data-camera hidden><div data-frame></div><small data-camera-state></small><button data-close-up hidden></button></div>
    <div class="rrb-scrub">
      <svg class="rrb-profile" role="img" aria-label="Elevation by driving distance" viewBox="0 0 300 54" preserveAspectRatio="none">
        <defs><linearGradient id="rrb-height" x2="0" y2="1">
          <stop stop-color="#ff393f" stop-opacity=".45"/><stop offset="1" stop-color="#ff393f" stop-opacity=".04"/>
        </linearGradient></defs>
        <polygon fill="url(#rrb-height)" points="0,54 ${points} 300,54"/>
        <polyline stroke-width="2" stroke="#ff474c" fill="none" points="${points}"/>
        <line data-hair y1="0" y2="54" stroke="#61f3cc" stroke-width="2"/>
      </svg>
      <input data-scrub type="range" min="0" max="${length}" step="any" aria-label="Position along course">
    </div>
    <div class="rrb-transport">
      <button data-previous aria-label="Previous section">${icon(ChevronLeft)}</button>
      <button data-ride aria-label="Play preview"></button>
      <button data-next aria-label="Next section">${icon(ChevronRight)}</button>
      <button data-driver aria-pressed="false">${icon(Video)}Driver view</button>
    </div>
    <button data-other hidden></button>
    <p data-turn></p>
    <p data-infrastructure hidden></p>
    <button data-pace-hint hidden></button>
    <dl class="rrb-measures">
      <div><dt>Elevation</dt><dd data-altitude></dd></div>
      <div><dt>Grade</dt><dd data-grade></dd></div>
      <div><dt>Surface</dt><dd data-material></dd></div>
      <div><dt>Left edge</dt><dd data-left></dd></div>
      <div><dt>Right edge</dt><dd data-right></dd></div>
      <div><dt>Cover</dt><dd data-forest></dd></div>
    </dl>
    <p data-profile></p><p data-quality></p><p data-sight></p>
    <p data-view-model hidden></p>
    <details data-detail><summary>Sources &amp; coverage</summary>
      <p data-line></p><p data-routing hidden></p><p data-goal-result hidden></p><p data-goal-here hidden></p><p data-share></p><p data-providers></p><p data-origin></p><p data-elevation></p><p data-land></p><p data-height-source></p><div data-credits></div>
    </details>
    <label class="rrb-motion"><input type="checkbox" data-occupancy> Show roadside clearances</label>
    <p data-clearances hidden></p>
    <button data-gap>Next uncertain section ${icon(ChevronRight)}</button>
    <label class="rrb-motion"><input type="checkbox" data-reduced> Reduce motion</label>`
  if (facts.ledger) {
    for (const row of [facts.ledger.pack, ...credits(facts.ledger)].filter(Boolean)) {
      const line = document.createElement('p')
      line.textContent = row
      get('credits').append(line)
    }
  }
  if (course.selection) {
    const r = course.selection
    get('routing').hidden = false
    set(
      'routing',
      'Original search · ' +
        course.network.candidates +
        ' routes scored · cost ' +
        r.loss.toFixed(2) +
        ' · length ' +
        r.distanceLoss.toFixed(2) +
        ' · elevation ' +
        r.elevationLoss.toFixed(2) +
        ' · surface ' +
        r.surfaceLoss.toFixed(2) +
        ' · turns ' +
        r.cornerLoss.toFixed(2) +
        (r.goals ? ' · less bonuses ' + (r.base - r.loss).toFixed(2) : '') +
        '. Scores use estimated road and terrain data before final smoothing.',
    )
  }
  const requested = course.selection?.goals
  if (requested) {
    const keys = Object.keys(requested)
    const goals = {
      ...requested,
      ...drivingGoals(
        keys,
        samples.map((p) => ({ ...p, meters: p.d })),
        profile.calls,
        !course.terrain?.fictional,
      ),
    }
    if (requested.scenic) goals.scenic = outlookGoal(length, geography.outlooks)
    get('goal-result').hidden = false
    set(
      'goal-result',
      'This direction · ' +
        keys.map((k) => goalLabel(k, goals[k], false)).join('. ') +
        '. Landscape uses the planning samples.',
    )
  }
  const slider = get('scrub')
  let selected,
    playing = false,
    animation,
    lastTime,
    draw,
    camera,
    removed = false
  get('reduced').checked = resume.reduced ?? reduced
  get('detail').open = !!resume.details
  const observations = new Map(facts.observations.map((o) => [o.id, o]))
  const source = (key) => {
    const o = observations.get(key)
    const s = facts.sources.find((s) => s.id === o.source)
    return [
      s.name,
      s.release ? 'release ' + s.release : 'release unknown',
      s.date?.slice(0, 10) || 'date unknown',
      s.id === 'canopy' && s.resolution ? unit(s.resolution, 1) + ' grid' : '',
      o.method,
      o.confidence,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const coverage = Object.entries(geography.coverage)
    .filter(([, metres]) => metres > 0)
    .map(([quality, metres]) => quality + ' ' + unit(metres, 1))
    .join(' · ')
  const width = sections.filter((s) => s.width).reduce((sum, s) => sum + s.end - s.start, 0)
  const localWidth = sections
    .filter((s) => s.widthEvidence?.startsWith('material/player/'))
    .reduce((sum, s) => sum + s.end - s.start, 0)
  const dem = facts.sources.find((s) => s.id === 'dem')
  const pitch = length / (samples.length - 1)
  set(
    'line',
    'Planned ' +
      unit(facts.planned) +
      ' → driven ' +
      unit(length) +
      ' · ' +
      unit(pitch, 2) +
      ' mean sample spacing',
  )
  set(
    'share',
    (course.geometryAssists?.minimumWidth ? 'Width with assistance ' : 'Mapped width ') +
      unit(width - localWidth) +
      (localWidth ? ' · local width ' + unit(localWidth) : '') +
      ' · standard ' +
      unit(length - width) +
      '. Surface evidence ' +
      coverage +
      '. Forest ' +
      unit(geography.coverMetres.forest) +
      ' · open ' +
      unit(geography.coverMetres.open) +
      ' · unknown cover ' +
      unit(geography.coverMetres.unknown) +
      '.',
  )
  set(
    'elevation',
    source('grade') +
      (dem.nativeResolution
        ? ' · native resolution ' + unit(dem.nativeResolution) + ' · '
        : ' · native resolution unknown · ') +
      (dem.resolution ? unit(dem.resolution) + ' grid' : 'grid unknown') +
      (dem.backgroundResolution ? ' · ' + unit(dem.backgroundResolution) + ' background grid' : '') +
      (course.fit?.metrics ? ' · absolute datum and vertical error unknown' : ''),
  )
  const evidence = report(course)
  const budget = imageBudget(true)
  const attempts = course.delivery ?? []
  const missing = attempts.filter((p) => p.failure).map((p) => p.id + ' (' + p.failure + ')')
  set(
    'providers',
    [
      evidence.roads + ' · ' + unit(evidence.mapped) + ' mapped',
      unit(evidence.surface) + ' with surface evidence',
      evidence.poi ? evidence.poi + ' linked place' + (evidence.poi === 1 ? '' : 's') : 'Place coverage unknown',
      evidence.terrain || 'Unknown ground',
      evidence.grid ? evidence.grid.toLocaleString() + ' base grid cells' : 'Ground coverage unknown',
      'Vertical datum unverified',
      evidence.image || 'No base image',
      evidence.image && !budget.detail && (budget.limit ? 'Reduced image detail for memory' : 'Image rendering off for memory'),
      course.pack?.coverage.image === 'partial' && 'Partial imagery',
      attempts.length && Math.ceil(attempts.reduce((sum, p) => sum + p.bytes, 0) / 1024) +
        ' KiB read during generation (response bodies only)',
      ...missing,
    ].filter(Boolean).join(' · '),
  )
  const name = (id) => landmarks.find((p) => p.id === id)?.name ?? id
  const overlay = L.layerGroup().addTo(map)
  let mask, cell
  function clearances(m) {
    const enabled = get('occupancy').checked
    const bin = Math.floor(m / 3)
    if (enabled && cell === bin) return
    cell = enabled ? bin : null
    overlay.clearLayers()
    get('clearances').hidden = !enabled
    if (!enabled) return
    mask ??= occupancy(road, geo)
    const { occupied, rejected } = mask.debug(bin * 3)
    for (const { x, z, size } of occupied)
      L.rectangle([xy({ x, z }), xy({ x: x + size, z: z + size })], {
        color: '#61f3cc',
        weight: 1,
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(overlay)
    for (const { a, b } of rejected)
      L.polyline([xy(a), xy(b)], { color: '#ffac42', weight: 4, interactive: false }).addTo(overlay)
    const reasons = [...new Set(rejected.map((r) => r.kind))]
    const mapped = [...new Set(occupied.flatMap((c) => c.kinds))]
    set(
      'clearances',
      'Mint grid · ' +
        mapped.join(', ') +
        ' · ' +
        rejected.length +
        ' blocked rail spans in amber' +
        (reasons.length ? ' · ' + reasons.join(', ') : ''),
    )
    marker.bringToFront()
  }
  get('occupancy').checked = !!resume.occupancy
  get('occupancy').onchange = () => clearances(selected.m)
  const objects = geography.infrastructure ?? []
  const markers = L.layerGroup().addTo(map)
  for (const f of objects) {
    const positions = f.points.map(([x, z]) => xy({ x, z }))
    const color = f.reason ? '#ffac42' : '#ddf2ff'
    const marker =
      positions.length === 1
        ? L.circleMarker(positions[0], {
            color: '#161a20',
            weight: 1.5,
            fillColor: color,
            fillOpacity: 1,
            radius: f.kind === 'pylon' ? 4 : 6,
          })
        : L.polyline(positions, { color, weight: 4 })
    const label = document.createElement('span')
    label.textContent = f.kind.replaceAll('_', ' ') + ' · OSM ' + f.osm + (f.reason ? ' · ' + f.reason : '')
    marker
      .addTo(markers)
      .bindTooltip(label)
      .on('click', () => {
        const locations = f.locations.toSorted((a, b) => a.at - b.at)
        const next = locations.find((v) => v.at * length > selected.m + 1) ?? locations[0]
        seek(next.at * length)
      })
  }
  const guards = objects.length ? safetyPlan(road, earth(road, course, geo)) : []
  const closeUp = get('close-up')
  function offerModel(m) {
    const feature = objects
      .filter((f) => !f.reason && f.points.length === 1)
      .map((f) => ({
        f,
        distance: Math.min(...f.locations.map((v) => Math.abs(v.at * length - m))),
      }))
      .sort((a, b) => a.distance - b.distance)[0]
    closeUp.hidden = !draw || !feature || feature.distance > 32
    if (closeUp.hidden) return
    const title = feature.f.kind === 'pylon' ? 'Pylon model' : 'Station model'
    closeUp.textContent = title
    closeUp.setAttribute('aria-pressed', 'false')
    closeUp.onclick = () => {
      pause()
      const active = closeUp.getAttribute('aria-pressed') !== 'true'
      closeUp.setAttribute('aria-pressed', String(active))
      closeUp.textContent = active ? 'Back to road' : title
      draw(m, active ? feature.f : undefined)
    }
  }
  function move(m) {
    const previous = selected?.section
    selected = inspectAt(profile, m)
    const { section: s, p, note, material, grade, height, visible, nearby, sight, bridge, forest } = selected
    m = selected.m
    slider.value = m
    slider.setAttribute('aria-valuetext', unit(m) + ', section ' + (s.seq + 1))
    root.dataset.metre = String(m)
    root.dataset.occurrence = String(s.seq)
    set('station', unit(m) + ' / ' + unit(length))
    set('visit', s.seq + 1 + ' of ' + sections.length)
    const x = (300 * m) / length
    get('hair').setAttribute('x1', x)
    get('hair').setAttribute('x2', x)
    if (previous !== s) {
      const between = samples.filter((p) => p.d > s.start && p.d < s.end)
      highlight.setLatLngs([road.at(s.start), ...between, road.at(s.end)].map(xy))
    }
    marker.setLatLng(xy(p)).bringToFront()
    // Keep the selected point in the visible part of a zoomed-in map, clear
    // of the floating editor. Leaflet leaves the map still while it fits.
    map.panInside(marker.getLatLng(), mapPadding())
    marker.getElement().dataset.station = String(m)
    const hints = prefs.contextNotes ? profile.context : []
    const hint = hintAt(hints, m)
    const upcoming = hints?.find((h) => h.start > m) ?? hints?.[0]
    get('pace-hint').hidden = !upcoming
    if (upcoming) {
      set('pace-hint', 'Pace hint · ' + upcoming.label + ' · ' + unit(upcoming.start))
      get('pace-hint').onclick = () => seek(upcoming.start)
    }
    const structure = geography.structures?.find((s) => m >= s.start && m < s.end)
    const turn =
      note.direction === 'finish' ? 'Finish' : (note.direction === 'left' ? 'Left ' : 'Right ') + note.grade
    set(
      'turn',
      (hint ? hint.label + ' · ' : '') +
        turn +
        ' in ' +
        unit(Math.max(0, note.meters - m)) +
        (structure
          ? ' · ' +
            (bridge ? 'Bridge over stream' : structure.kind) +
            ' · IGN ' +
            structure.id +
            ' · modeled profile · clearance unknown'
          : bridge
            ? ' · Bridge over ' + bridge.water
            : ''),
    )
    if (objects.length) {
      const local = nearbyInfrastructure(objects, m, length, unit)
      const rails = guards
        .filter((r) => r.start <= m && m < r.end)
        .map((r) => (r.side < 0 ? 'left' : 'right') + ' ' + r.reason + (r.chevron ? ' with chevron' : ''))
      get('infrastructure').hidden = false
      set(
        'infrastructure',
        [
          local.length ? 'Overture Base · ' + local.join(' · ') : '',
          rails.length ? 'Generated safety rail · ' + rails.join(' and ') : 'No generated safety rail here',
        ]
          .filter(Boolean)
          .join(' · '),
      )
    }
    set('grade', (grade > 0 ? '+' : '') + grade.toFixed(1) + '%')
    set('altitude', unit(height))
    set('material', p.surface)
    set('left', unit(p.left, 2))
    set('right', unit(p.right, 2))
    set(
      'profile',
      'Shoulder ' +
        unit(p.shoulder, 2) +
        (s.shoulder == null ? ' (standard)' : '') +
        ' · Bank ' +
        (s.bank == null && !p.bank ? 'neutral (unknown)' : (100 * p.bank).toFixed(1) + '%'),
    )
    const stand = selected.stand
    set('forest', forest ? 'Forest' : s.cover)
    const quality = observations.get(material.evidence).confidence
    set(
      'quality',
      facts.fictional
        ? 'Fictional practice road · no mapped road evidence'
        : (s.widthEvidence
            ? observations.get(s.widthEvidence).confidence + ' width'
            : s.width
              ? 'Mapped width'
              : 'Width unknown · standard edges') +
            ' · ' +
            quality +
            ' surface' +
            (course.terrain.fictional ? ' · simulated elevation' : ''),
    )
    set(
      'sight',
      visible
        ? 'Visible landmark · ' + name(visible.building) + ' in ' + unit(Math.max(0, visible.start - m))
        : (sight
            ? 'Possible sight line · ' + name(sight.building)
            : nearby.length
              ? 'Nearby · ' + nearby.map((p) => p.name).join(', ')
              : 'No verified landmark ahead') + (sight || nearby.length ? ' · visibility unverified' : ''),
    )
    const { assessment, outlook } = selected
    const reasons = {
      terrain: 'Terrain blocks the view',
      obstacle: 'Structure blocks the view',
      canopy: 'Trees may obscure the view',
      uncertainObstacle: 'Possible obstruction',
      terrainGap: 'Ground data incomplete',
      angularSize: 'Only a glimpse',
      facade: 'Facade may be visible',
    }
    const model = [
      assessment &&
        [reasons[assessment.reason] ?? 'Sight estimate', assessment.method].filter(Boolean).join(' · '),
      outlook && (outlook.confirmed ? 'Verified valley view' : 'Possible valley view · partial coverage'),
    ].filter(Boolean)
    get('view-model').hidden = !model.length
    set('view-model', model.join(' · '))
    if (requested) {
      // Original cost uses planning stationing. Display it approximately
      // alongside the calibrated source fraction for this directed visit.
      const at = facts.reversed ? 1 - m / length : m / length
      const matches = Object.entries(requested)
        .filter(([, g]) => g.bonus > 0 && g.ranges.some(([a, b]) => a <= at && at <= b))
        .map(
          ([key, g]) =>
            goalNames[key] +
            ' (' +
            (g.source ?? (key === 'climb' ? course.terrain.source : 'road geometry')) +
            ')',
        )
      get('goal-here').hidden = !matches.length
      set('goal-here', 'Original goal near this section · ' + matches.join(' · '))
    }
    const wayVisit = facts.linear?.visits[s.visit]
    const fraction = wayVisit && sourceAt(facts.linear, wayVisit, facts.reversed ? length - m : m)
    const station = facts.stations.find((p) => nearby.some((n) => n.place === p.place))
    set(
      'origin',
      (material.way == null ? '' : 'Way ' + material.way + ' · ') +
        (wayVisit
          ? 'Visit ' + (s.visit + 1) + ' · ' + (100 * fraction).toFixed(2) + '% along source · '
          : '') +
        source(material.evidence) +
        (wayVisit?.surfaceClass ? ' · ' + wayVisit.surfaceClass + ' class' : '') +
        (wayVisit?.rawSurface ? ' · surface=' + wayVisit.rawSurface : '') +
        (wayVisit?.roadClass ? ' · highway=' + wayVisit.roadClass : '') +
        (wayVisit?.tracktype ? ' · tracktype=' + wayVisit.tracktype : '') +
        '. ' +
        source(s.widthEvidence ?? (s.width ? 'width' : 'default')) +
        supportText(geography.widthMatches, s.seq, fraction) +
        (observations.get(s.widthEvidence)?.confidence === 'assisted'
          ? ' · original ' + unit(observations.get(s.widthEvidence).raw, 2)
          : '') +
        (s.shoulder != null ? ' · shoulder ' + unit(s.shoulder, 2) : '') +
        '. Width includes any taper.',
    )
    set(
      'land',
      [
        stand ? source(stand.evidence) : s.cover !== 'unknown' && source('forest'),
        stand?.side &&
          'Trees on ' +
            (stand.side === 'both' ? 'both sides' : 'the ' + stand.side) +
            ' · ' +
            unit(8) +
            '–' +
            unit(18) +
            ' from centreline',
        stand?.medianM != null &&
          'Canopy median ' + unit(stand.medianM) + ' · 90th percentile ' + unit(stand.p90M),
        s.validCover != null && Math.round(s.validCover * 100) + '% of cover samples classified',
        course.pilot && !course.pilot.heights?.length && 'Seeded regional trees · height data unavailable',
        sight && source('model'),
        nearby.length && source('near'),
        nearby.length && source('place'),
        station?.ambiguous && 'Multiple possible road positions',
        station &&
          !station.ambiguous &&
          Number.isFinite(station.offsetM) &&
          'Place offset ' +
            unit(Math.abs(station.offsetM)) +
            (station.offsetM > 0 ? ' left' : station.offsetM < 0 ? ' right' : ''),
      ]
        .filter(Boolean)
        .join('. '),
    )
    const building = nearby[0]?.building ?? facts.buildings.find((b) => b.near.includes(s.seq))?.id
    const heightRecord =
      building && facts.ledger?.records.find((r) => r.asset === building && r.field === 'Building height')
    set(
      'height-source',
      heightRecord
        ? 'Building height · ' +
            (heightRecord.confidence === 'estimated' ? 'estimated ' : '') +
            unit(heightRecord.valueM, 1) +
            ' · ' +
            heightRecord.dataset +
            ' · ' +
            heightRecord.method +
            ' · ' +
            building
        : '',
    )
    get('previous').disabled = m <= 0
    get('next').disabled = m >= length
    if (get('occupancy').checked) clearances(m)
    draw?.(m)
    if(objects.length)offerModel(m)
  }
  function pause() {
    playing = false
    cancelAnimationFrame(animation)
    get('ride').innerHTML = icon(Play)
    get('ride').setAttribute('aria-label', 'Play preview')
  }
  function seek(m) {
    pause()
    get('other').hidden = true
    move(m)
  }
  function tick(now) {
    if (!playing || removed) return
    const dt = now - lastTime
    if (dt >= (get('reduced').checked ? 1000 : 42)) {
      move(selected.m + (get('reduced').checked ? 5 : Math.min(250, dt) * 0.016))
      lastTime = now
    }
    if (selected.m >= length) pause()
    else animation = requestAnimationFrame(tick)
  }
  get('ride').onclick = () => {
    if (playing) return pause()
    if (selected.m >= length) move(0)
    get('other').hidden = true
    playing = true
    lastTime = performance.now()
    get('ride').innerHTML = icon(Pause)
    get('ride').setAttribute('aria-label', 'Pause preview')
    animation = requestAnimationFrame(tick)
  }
  slider.oninput = () => seek(slider.valueAsNumber)
  slider.onkeydown = (event) => {
    const steps = {
      ArrowLeft: -pitch,
      ArrowDown: -pitch,
      ArrowRight: pitch,
      ArrowUp: pitch,
      PageUp: 40,
      PageDown: -40,
      Home: -length,
      End: length,
    }
    if (!Object.hasOwn(steps, event.key)) return
    event.preventDefault()
    seek(selected.m + steps[event.key])
  }
  get('previous').onclick = () => seek(sections[Math.max(0, selected.section.seq - 1)].start)
  get('next').onclick = () => seek(selected.section.end)
  const uncertain = surfaces.filter(
    (r) =>
      !['mapped', 'reviewed', 'edited'].includes(observations.get(r.evidence).confidence) ||
      !sections[r.seq].width,
  )
  get('gap').hidden = !uncertain.length
  get('gap').onclick = () => seek((uncertain.find((r) => r.start > selected.m) ?? uncertain[0]).start)
  function pick({ latlng }) {
    const x = (latlng.lng - geo.lon) * geo.sx,
      z = (geo.lat - latlng.lat) * geo.sz
    const point = map.latLngToContainerPoint(latlng)
    const radius = latlng.distanceTo(map.containerPointToLatLng(point.add([16, 0])))
    const visits = mapVisits(samples, x, z, radius, selected.m)
    if (!visits.length) return
    seek(visits[0])
    root.scrollIntoView({ block: 'nearest' })
    if (visits.length < 2) return
    let i = 0
    const other = get('other')
    other.hidden = false
    other.textContent = 'Switch visit · ' + visits.length + ' approaches'
    other.onclick = () => move(visits[++i % visits.length])
  }
  map.on('click', pick)
  function hideCamera() {
    camera?.abort()
    camera = draw = null
    closeUp.hidden=true
    get('driver').setAttribute('aria-pressed', 'false')
    get('camera').hidden = true
  }
  async function showCamera() {
    camera = new AbortController()
    const { signal } = camera
    get('camera').hidden = false
    root.scrollIntoView({ block: 'start' })
    get('driver').setAttribute('aria-pressed', 'true')
    set('camera-state', 'Loading driver view…')
    try {
      const { driverPreview } = await import('./driver-preview.js')
      const render = await driverPreview(get('frame'), profile, course, signal)
      if (signal.aborted) return
      draw = render
      draw(selected.m)
      offerModel(selected.m)
      set('camera-state', '')
    } catch {
      if (signal.aborted) return
      camera.abort()
      draw = null
      set('camera-state', '3D view unavailable · use the map and profile')
    }
  }
  get('driver').onclick = () => (camera ? hideCamera() : showCamera())
  get('frame').onpointerdown = (event) => {
    const frame = event.currentTarget
    frame.setPointerCapture(event.pointerId)
    const rect = frame.getBoundingClientRect()
    frame.onpointermove = (e) => {
      if (frame.hasPointerCapture(e.pointerId)) seek((length * (e.clientX - rect.left)) / rect.width)
    }
    frame.onpointermove(event)
  }
  pause()
  move(resume.m ?? 0)
  if (resume.camera) showCamera()
  return {
    seek,
    state: () => ({
      m: selected.m,
      camera: !!camera,
      reduced: get('reduced').checked,
      details: get('detail').open,
      occupancy: get('occupancy').checked,
    }),
    close() {
      removed = true
      pause()
      hideCamera()
      map.off('click', pick)
      markers.remove()
      overlay.remove()
      marker.remove()
      highlight.remove()
      root.replaceChildren()
    },
  }
}