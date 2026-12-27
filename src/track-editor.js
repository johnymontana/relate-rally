import { engineModule, spatialModule } from './graph/modules.js'
import L from 'leaflet'
import { pinsNetwork, extent } from './geo/build.js'
import { TRACK_BYTES } from './geo/track.js'
import { pinEditor } from './pin-editor.js'

const latLng = ([x, y]) => [y, x]
export async function trackEditor({ root, map, overlay, fit, signal, file, show, finish, cancel }) {
  if (!file.size || file.size > TRACK_BYTES) throw Error('Use a nonempty GPX or GeoJSON file up to 4 MiB.')
  const { default: TrackWorker } = await import('./geo/track.worker.js?worker&inline')
  signal.throwIfAborted()
  const worker = new TrackWorker()
  const box = root.querySelector('[data-track-editor]')
  box.innerHTML = `<h3>Private drive</h3>
    <p>Choose one continuous part. Trim private ends before looking up roads. Your file stays on this device. Saved roads can still reveal a trip.</p>
    <fieldset disabled>
      <label>Track part<select data-track-part></select></label>
      <div class="rrb-trim"><label>From (m)<input data-trim-start type="number" min="0" step="1" value="0"></label>
      <label>To (m)<input data-trim-end type="number" min="300" step="1"></label></div>
      <button data-trim>Preview trim</button>
    </fieldset>
    <p data-track-note role="status">Reading locally…</p>
    <button data-match-drive hidden></button>
    <button data-accept-drive hidden>Review pins</button>
    <button data-cancel-drive>Cancel import</button>`
  const el = (key) => box.querySelector('[data-' + key + ']')
  const part = el('track-part'),
    start = el('trim-start'),
    end = el('trim-end'),
    fields = box.querySelector('fieldset')
  const note = el('track-note'),
    match = el('match-drive'),
    accept = el('accept-drive')
  let lengths, area, ways, recipe
  function close() {
    worker.terminate()
    box.replaceChildren()
    overlay.clearLayers()
  }
  signal.addEventListener('abort', close, { once: true })
  function reset() {
    match.hidden = accept.hidden = true
    ways = recipe = area = null
    overlay.clearLayers()
    note.textContent = 'Choose 300–8,000 m and preview the trim.'
  }
  function choose() {
    reset()
    start.value = '0'
    const length = lengths[Number(part.value)]
    end.value = String(Math.min(8000, length))
    end.max = String(length)
  }
  function error(message) {
    fields.disabled = false
    note.textContent = message
    match.disabled = false
  }
  worker.onerror = (e) => {
    e.preventDefault()
    note.textContent = 'Cannot process this track. Cancel import and try a smaller file.'
    fields.disabled = true
    match.hidden = accept.hidden = true
    worker.terminate()
  }
  worker.onmessage = ({ data }) => {
    if (signal.aborted) return
    if (data.error) {
      error(data.error)
      if (!lengths) fields.disabled = true
      return
    }
    fields.disabled = false
    if (data.lengths) {
      lengths = data.lengths
      for (const [i, m] of lengths.entries()) {
        const option = new Option('Part ' + (i + 1) + ' · ' + Math.round(m) + ' m', String(i))
        option.disabled = m < 300
        part.add(option)
      }
      part.value = String(lengths.findIndex((m) => m >= 300))
      choose()
    } else if (data.line) {
      area = data.area
      const raw = L.polyline(data.line.map(latLng), {
        color: '#ffbe58',
        weight: 6,
        dashArray: '4 7',
        interactive: false,
      }).addTo(overlay)
      fit(raw.getBounds())
      match.hidden = false
      match.disabled = false
      if (area.local) {
        note.textContent =
          'Amber · trimmed recording. The Turini pack covers this section. No provider lookup.'
        match.textContent = 'Match offline'
      } else {
        const bounds = (m) =>
          extent(area.polygon, m)
            .map((v) => v.toFixed(7))
            .join(', ')
        note.textContent =
          'Amber · trimmed recording. Matching shares only these bounds with OpenStreetMap (west, south, east, north) · ' +
          bounds(180) +
          '. Generating later requests terrain, imagery and optional landscape inside ' +
          bounds(350) +
          '.'
        match.textContent = 'Request OSM roads and match'
      }
    } else {
      const result = data.match
      recipe = result.recipe
      match.hidden = true
      accept.hidden = false
      for (const line of result.lines)
        L.polyline(line.map(latLng), { color: '#5ce7ce', weight: 3, interactive: false }).addTo(overlay)
      for (const p of result.uncertain)
        L.circleMarker(latLng(p), { color: '#ff575d', radius: 5, interactive: false }).addTo(overlay)
      note.textContent =
        'Mint · ' +
        Math.round(result.metres) +
        ' m matched road. Amber · trimmed recording. ' +
        (recipe.recording.review
          ? 'Check competing roads and red uncertain samples (' +
            recipe.recording.uncertain +
            '). Adjust pins before applying.'
          : 'Check the suggested route and pins before applying.')
      accept.textContent = recipe.recording.review ? 'Review uncertain match' : 'Review pins'
    }
  }
  part.onchange = choose
  start.oninput = end.oninput = reset
  el('trim').onclick = () => {
    reset()
    fields.disabled = true
    worker.postMessage({ index: Number(part.value), start: start.valueAsNumber, end: end.valueAsNumber })
  }
  match.onclick = async () => {
    fields.disabled = true
    match.disabled = true
    note.textContent = 'Matching road positions and checking gaps…'
    try {
      const relateWasm = await engineModule(signal)
      ways = await pinsNetwork(area.polygon, signal)
      if (!signal.aborted) worker.postMessage({ ways, relateWasm })
    } catch {
      if (!signal.aborted) error('Could not load roads for this area. Adjust the trim or retry.')
    }
  }
  accept.onclick = async () => {
    const proposal = { ways, recipe }
    const polygon = area.polygon
    close()
    signal.removeEventListener('abort', close)
    show('progress')
    try {
      await pinEditor(
        root.querySelector('[data-pin-editor]'),
        map,
        overlay,
        polygon,
        proposal,
        signal,
        () => show('pin-editor'),
        (next) => {
          if (!next || next === proposal) cancel()
          else finish(next, polygon)
        },
      )
    } catch {
      if (!signal.aborted) cancel('Could not prepare route pins. Try another section.')
    }
  }
  el('cancel-drive').onclick = () => cancel()
  show('track-editor')
  let spatialWasm = await spatialModule(signal)
  // The private reader accepts local modules or bytes only. Resolve the
  // loader's URL fallback here so the recording worker stays offline.
  if (typeof spatialWasm === 'string') {
    const response = await fetch(spatialWasm, { signal })
    if (!response.ok) throw Error('Could not load the local track reader.')
    spatialWasm = await response.arrayBuffer()
  }
  signal.throwIfAborted()
  worker.postMessage({ file, spatialWasm })
}
