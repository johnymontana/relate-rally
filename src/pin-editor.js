import L from 'leaflet'
import { openSpatial } from '@johnymontana/spatially-relate'
import { pinLimit, nearby, position, reference, validateRecipe } from './geo/pins.js'
import { prepareNetwork } from './geo/network.js'
import { summit } from './geo/summit-data.js'
import { inside } from './geo/roads.js'
import { pinsNetwork } from './geo/build.js'
import { preloadGraph } from './graph/index.js'

const latLng = ([x, y]) => [y, x]
const searchKey = (s) => s.toLowerCase().replaceAll(/\s/g, '')
function roadName(edge) {
  const ref = summit.ways.includes(edge.wayId) ? 'M70' : edge.ref
  return (
    (ref ? ref + ' · ' : '') +
    edge.name +
    ' · ' +
    Math.round(edge.meters) +
    ' m · level ' +
    (edge.level ?? 0) +
    ' · #' +
    (edge.id + 1)
  )
}

// Draft operations are local until Apply. The saved references identify
// the source span and orientation, never the transient graph's row number.
export async function pinEditor(root, map, overlay, polygon, previous, signal, ready, commit) {
  const [ways, engine, spatial] = await Promise.all([
    previous?.ways ?? pinsNetwork(polygon, signal),
    import('@relate/relate-wasm/relate_bg.wasm?url'),
    import('@johnymontana/spatially-relate/spatial.wasm?url'),
    preloadGraph(),
  ])
  signal.throwIfAborted()
  const { edges } = prepareNetwork(ways, polygon, null)
  if (!edges.length) throw Error('No mapped links to pin. Draw a wider area.')
  const byRef = new Map(edges.map((e) => [reference(e), e]))
  if (
    previous &&
    [...previous.recipe.stops.map((s) => s.ref), ...previous.recipe.excluded].some((ref) => !byRef.has(ref))
  )
    throw Error('These roads have changed. Clear the route choices and select them again.')
  const store = await openSpatial({
    ontology: false,
    relateWasm: engine.default,
    spatialWasm: spatial.default,
  })
  if (signal.aborted) {
    await store.close()
    return
  }
  const recipe = structuredClone(previous?.recipe ?? { stops: [], excluded: [] })
  const { stops, excluded } = recipe
  const landmark = summit.buildings.find((b) => b.place?.point && inside(b.place.point, polygon))?.place
  root.innerHTML = `<h3>Route pins</h3>
   <p>Tap the map or search by road. Pick a span and set the position. The first and last pins are the start and finish. Lock → requires the entire span from 0% to 100%. Lock ← drives it in reverse.</p>
   <input data-road-filter type="search" aria-label="Find road" placeholder="Find road or reference">
   <button data-near-hotel hidden>Roads near Les Chamois</button>
   <select data-span aria-label="Choose a road span"></select>
   <p data-offset aria-live="polite"></p>
   <label>Position <output data-percent></output>
   <input data-fraction type="range" min="0" max="100" step="0.1" value="50" aria-label="Position along road span"></label>
   <div class="rrb-pin-actions">
     <button data-add-pin>Add pin</button><button data-lock>Lock →</button><button data-lock-back>Lock ←</button>
     <button data-exclude>Exclude span</button>
   </div>
   <p data-pin-warning role="alert"></p>
   <div data-stop-list></div>
   <div class="rrb-pin-actions"><button data-clear-pins>Clear all</button><button data-cancel-pins>Cancel</button></div>`
  const el = (k) => root.querySelector('[data-' + k + ']')
  const filter = el('road-filter'),
    select = el('span'),
    slider = el('fraction')
  let selected,
    fraction = 0.5,
    choices = [],
    editing = -1
  const warn = (msg) => {
    el('pin-warning').textContent = msg
  }
  const drawLine = (edge, color, weight) =>
    L.polyline(edge.line.map(latLng), { color, weight, interactive: false }).addTo(overlay)
  function draw() {
    overlay.clearLayers()
    for (const ref of excluded) drawLine(byRef.get(ref), '#ff575d', 7)
    for (const [i, s] of stops.entries()) {
      const edge = byRef.get(s.ref)
      if (s.direction) drawLine(edge, '#ffbe58', 8)
      const point = position(store, edge, s.direction ? 0.5 : s.fraction)
      L.circleMarker(latLng(point), { radius: 5, color: '#fff', interactive: false })
        .bindTooltip(String(i + 1), { permanent: true, direction: 'top' })
        .addTo(overlay)
    }
    if (selected) {
      drawLine(selected, '#5ce7ce', 5)
      for (const t of [0, 1])
        L.circleMarker(latLng(position(store, selected, t)), {
          radius: 2,
          color: '#5ce7ce',
          interactive: false,
        })
          .bindTooltip(t ? '100%' : '0%', { permanent: true, direction: 'bottom', className: 'rrb-endpoint' })
          .addTo(overlay)
      L.circleMarker(latLng(position(store, selected, fraction)), {
        radius: 7,
        color: '#12171e',
        fillColor: '#5ce7ce',
        fillOpacity: 1,
        interactive: false,
      }).addTo(overlay)
    }
  }
  function update() {
    const choice = choices[Number(select.value)]
    selected = choice?.edge
    const disabled = !selected
    for (const action of ['add-pin', 'lock', 'lock-back', 'exclude', 'fraction'])
      el(action).disabled = disabled
    fraction = choice?.fraction ?? 0.5
    slider.value = String(100 * fraction)
    el('percent').textContent = (100 * fraction).toFixed(1) + '%'
    el('offset').textContent = disabled
      ? choices.length
        ? 'Select one of ' + choices.length + ' spans to confirm the road and level.'
        : 'No matching roads. Try another point.'
      : (choice.metres != null ? 'Snap ' + choice.metres.toFixed(1) + ' m · ' : '') +
        'OSM way ' +
        selected.wayId +
        ' · level ' +
        (selected.level ?? 0)
    draw()
    if (selected) map.panInside(latLng(position(store, selected, fraction)))
  }
  function list(hits, choose = false) {
    choices = hits
    select.replaceChildren(new Option('Choose road span', '-1'))
    for (const [i, c] of choices.entries()) {
      const prefix = c.metres == null ? '' : c.metres.toFixed(1) + ' m away · '
      select.add(new Option(prefix + roadName(c.edge), String(i)))
    }
    if (choose) select.value = '0'
    update()
  }
  function find() {
    const key = searchKey(filter.value)
    list(edges.filter((e) => searchKey(roadName(e)).includes(key)).map((edge) => ({ edge })))
  }
  function locate(point) {
    filter.value = ''
    list(nearby(store, edges, point, 65))
  }
  function tap({ latlng }) {
    locate([latlng.lng, latlng.lat])
  }
  function render() {
    const rows = el('stop-list')
    rows.replaceChildren()
    editing = -1
    el('add-pin').textContent = 'Add pin'
    const row = (label) => {
      const node = document.createElement('div')
      const text = document.createElement('p')
      text.textContent = label
      node.append(text)
      rows.append(node)
      return (title, fn, disabled = false) => {
        const b = document.createElement('button')
        b.textContent = title
        b.type = 'button'
        b.disabled = disabled
        b.onclick = fn
        node.append(b)
      }
    }
    for (const [i, s] of stops.entries()) {
      const edge = byRef.get(s.ref)
      const title = s.direction
        ? s.direction === 1
          ? 'Lock →'
          : 'Lock ←'
        : i === 0
          ? 'Start'
          : i === stops.length - 1
            ? 'Finish'
            : 'Via'
      const action = row(
        i +
          1 +
          ' · ' +
          title +
          ' · ' +
          roadName(edge) +
          (s.direction ? '' : ' · ' + (s.fraction * 100).toFixed(1) + '%'),
      )
      const swap = (j) => {
        ;[stops[i], stops[j]] = [stops[j], stops[i]]
        render()
      }
      action('Earlier', () => swap(i - 1), !i)
      action('Later', () => swap(i + 1), i === stops.length - 1)
      if (!s.direction)
        action('Adjust', () => {
          editing = i
          const options = choices.filter((c) => c.edge !== edge)
          list([{ edge, fraction: s.fraction }, ...options], true)
          el('add-pin').textContent = 'Update ' + (i + 1)
          slider.focus()
        })
      action('Remove', () => {
        stops.splice(i, 1)
        render()
      })
    }
    for (const [i, ref] of excluded.entries()) {
      row('Excluded · ' + roadName(byRef.get(ref)))('Remove', () => {
        excluded.splice(i, 1)
        render()
      })
    }
    try {
      validateRecipe(recipe)
      warn('')
    } catch (error) {
      warn(error.message)
    }
    draw()
  }
  function add(direction) {
    if (!selected) return
    const ref = reference(selected)
    const s = direction ? { ref, direction } : { ref, fraction }
    if (editing >= 0 && !direction) stops[editing] = s
    else if (stops.length + excluded.length < pinLimit(recipe)) stops.push(s)
    else return warn('Remove a choice first. Maximum ' + pinLimit(recipe) + '.')
    render()
  }
  const confirm = root.closest('.rrb-panel').querySelector('[data-use-pins]')
  const close = () => {
    map.off('click', tap)
    confirm.onclick = null
    overlay.clearLayers()
    root.replaceChildren()
    void store.close()
  }
  signal.addEventListener('abort', close, { once: true })
  confirm.onclick = () => {
    try {
      validateRecipe(recipe)
    } catch (error) {
      warn(error.message)
      el('pin-warning').scrollIntoView({ block: 'nearest' })
      return
    }
    commit(stops.length || excluded.length ? { ways, recipe } : null)
  }
  el('cancel-pins').onclick = () => commit(previous)
  el('clear-pins').onclick = () => {
    stops.length = 0
    excluded.length = 0
    render()
  }
  el('add-pin').onclick = () => add(0)
  el('lock').onclick = () => add(1)
  el('lock-back').onclick = () => add(-1)
  el('exclude').onclick = () => {
    const ref = reference(selected)
    if (stops.length + excluded.length >= pinLimit(recipe))
      return warn('Remove a choice first. Maximum ' + pinLimit(recipe) + '.')
    if (!excluded.includes(ref)) excluded.push(ref)
    render()
  }
  if (landmark) {
    el('near-hotel').hidden = false
    el('near-hotel').onclick = () => locate(landmark.point)
  }
  filter.oninput = find
  select.onchange = update
  slider.oninput = () => {
    fraction = Number(slider.value) / 100
    el('percent').textContent = (fraction * 100).toFixed(1) + '%'
    el('offset').textContent = 'Adjusted position · OSM way ' + selected.wayId
    draw()
  }
  map.on('click', tap)
  ready()
  find()
  render()
}
