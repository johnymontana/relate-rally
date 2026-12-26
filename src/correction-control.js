import { rangeEdit, buildingEdit, corrected, rebaseEdits } from './geo/corrections.js'
import { listCourses, loadCourse } from './graph/storage.js'
import { placesIn } from './geo/buildings.js'
import { occupancy } from './geo/occupancy.js'

function checkPlacement(profile) {
  const { geo, road } = profile
  const all = road.geography?.buildings ?? []
  for (const item of all) {
    if (!item.edited) continue
    const test = Object.create(road)
    test.geography = { ...road.geography, buildings: all.filter((b) => b !== item) }
    const mask = occupancy(test, geo)
    const ring = item.ring.map(([x, y]) => ({ x: (x - geo.lon) * geo.sx, z: (geo.lat - y) * geo.sz }))
    for (const [i, p] of ring.entries()) {
      const obstacle = mask.hit(p, 0.5, ring[(i + 1) % ring.length], null)
      if (obstacle) throw Error('This position conflicts with ' + obstacle.kind + '. Try a different shift.')
    }
  }
}

const markup = `
 <summary>Local corrections</summary>
 <p>Preview changes on a copy. Save to keep them. Original evidence stays with the copy.</p>
 <fieldset>
 <label>Change<select data-fix-field><option value="surface">Surface</option><option value="width">Road width</option><option value="lock">Protect range on refresh</option><option value="move">Move building</option><option value="hide">Hide building</option></select></label>
 <div data-fix-span>
  <div class="rrb-ends">
    <label>From (m)<input type="number" min="0" step="0.1" data-fix-lo></label>
    <label>To (m)<input type="number" min="0" step="0.1" data-fix-hi></label>
    <button data-fix-use-lo>Use cursor</button><button data-fix-use-hi>Use cursor</button>
  </div>
  <label data-fix-paving>Surface<select data-fix-preset><option>gravel</option><option>asphalt</option><option>dirt</option></select></label>
  <label data-fix-edge>Width (m)<input type="number" min="2.4" max="12" step="0.1" value="5.5" data-fix-width></label>
  <label data-fix-scope>Apply to<select data-fix-all><option value="one">This visit only</option><option value="all">All passes on this road</option></select></label>
 </div>
 <div data-fix-object>
   <label>Building<select data-fix-building></select></label>
   <div data-fix-shift class="rrb-ends">
    <label>East (m)<input type="number" step="0.1" value="1" data-fix-east></label>
    <label>North (m)<input type="number" step="0.1" value="0" data-fix-north></label>
   </div>
 </div>
 <p data-fix-impact></p>
 <p role="status" data-fix-status></p>
 <button data-fix-apply>Preview correction</button>
 <div class="rrb-history"><button data-fix-undo>Undo</button><button data-fix-redo>Redo</button><button data-fix-reset>Reset</button></div>
 <p data-fix-list></p>
 <label>Use corrections from<select data-fix-other></select></label>
 <button data-fix-refresh>Compare with this draft</button>
 <label data-fix-copy><input data-fix-best type="checkbox"> Copy best if driving inputs match</label>
 </fieldset>
`

export function corrections(root) {
  root.innerHTML = markup
  const get = (k) => root.querySelector('[data-fix-' + k + ']')
  const num = (k) => get(k).valueAsNumber
  let id,
    reversed,
    redo = [],
    token = 0
  return function bind(course, inspector, active, lock, publish, signal, source) {
    root.hidden = !course.facts?.linear || course.fictional
    if (root.hidden) return
    const serial = ++token
    const previous = course.corrections?.edits ?? []
    const buildings = course.corrections?.base.buildings ?? course.facts.buildings
    if (id !== course.id) {
      id = course.id
      reversed = course.facts.reversed
      redo = []
      root.open = false
      get('best').checked = false
      get('field').value = 'surface'
      get('all').value = 'one'
      get('status').textContent = ''
      get('lo').value = Math.min(Math.floor(inspector.state().m), Math.max(0, Math.floor(course.length) - 40))
      get('hi').value = Math.min(Math.floor(course.length), num('lo') + 40)
    }
    if (reversed !== course.facts.reversed) {
      reversed = course.facts.reversed
      const lo = num('lo'),
        hi = num('hi')
      if ([lo, hi].every(Number.isFinite)) {
        get('lo').value = Math.max(0, +(course.length - hi).toFixed(2))
        get('hi').value = Math.min(course.length, +(course.length - lo).toFixed(2))
      }
      get('status').textContent = 'Ranges now follow the return direction.'
    }
    get('copy').hidden = !source
    get('use-lo').onclick = () => (get('lo').value = +inspector.state().m.toFixed(1))
    get('use-hi').onclick = () => (get('hi').value = Math.min(course.length, +inspector.state().m.toFixed(1)))
    get('building').replaceChildren(
      ...buildings.map((b) => new Option(placesIn(b)[0]?.name ?? 'Building …' + b.id.slice(-7), b.id)),
    )
    get('field')
      .querySelectorAll('option')
      .forEach((o) => (o.disabled = ['move', 'hide'].includes(o.value) && !buildings.length))
    function mode() {
      const kind = get('field').value
      const object = ['move', 'hide'].includes(kind)
      get('span').hidden = object
      get('paving').hidden = kind !== 'surface'
      get('edge').hidden = kind !== 'width'
      get('scope').hidden = kind === 'lock'
      get('object').hidden = !object
      get('shift').hidden = kind === 'hide'
      get('impact').textContent = object
        ? 'Scenery only. Sight estimates will be cleared. Moves are relative to the original, up to 10 m.'
        : kind === 'lock'
          ? 'Require a unique matching source range, direction, length and surface on refresh.'
          : 'Changes handling. A different driving line, surface or width starts new times.'
    }
    get('field').onchange = mode
    mode()
    const describe = (e, ref = course) => {
      if (e.id)
        return (
          e.kind +
          ' …' +
          e.id.slice(-7) +
          (e.kind === 'move' ? ' · ' + e.east + ' m E, ' + e.north + ' m N' : '')
        )
      const a = e.spans[0].start,
        b = e.spans.at(-1).end
      const pos = (x) => +(x * ref.length).toFixed(1)
      const [lo, hi] = ref.facts.reversed ? [1 - b, 1 - a] : [a, b]
      return (
        pos(lo) +
        '–' +
        pos(hi) +
        ' m · ' +
        (e.kind === 'lock' ? 'protected' : e.value + (e.kind === 'width' ? ' m' : '')) +
        (e.all ? ' · all passes' : '')
      )
    }
    get('list').textContent = previous.map((e) => describe(e)).join(' / ') || 'No local corrections.'
    get('undo').disabled = get('reset').disabled = !previous.length
    get('redo').disabled = !redo.length
    const fieldset = root.querySelector('fieldset')
    fieldset.disabled = false
    async function run(action) {
      if (!active() || fieldset.disabled) return
      const status = get('status')
      const cursor = inspector.state()
      status.textContent = 'Checking changes…'
      fieldset.disabled = true
      lock(true)
      try {
        const plan = await action()
        if (signal.aborted || serial !== token) return
        if (!plan) {
          status.textContent = 'Cancelled. The draft is unchanged.'
          return
        }
        const next = await corrected(course, plan.edits, signal)
        if (serial !== token || signal.aborted) return
        const before = cursor.m
        const after = plan.position ?? before
        const summary = publish(next, { ...cursor, m: after }, checkPlacement)
        redo = plan.redo ?? []
        get('redo').disabled = !redo.length
        status.textContent =
          (plan.object
            ? 'Building ' + (plan.object === 'move' ? 'moved' : 'hidden') + '. Sight estimates cleared.'
            : summary) + ' Save to keep this preview.'
      } catch (error) {
        if (!signal.aborted && serial === token) status.textContent = error.message
      } finally {
        if (!signal.aborted) {
          fieldset.disabled = false
          lock(false)
        }
      }
    }
    get('apply').onclick = () =>
      run(() => {
        const kind = get('field').value
        const object = kind === 'hide' || kind === 'move'
        const edit = object
          ? buildingEdit(course, get('building').value, num('east'), num('north'), kind === 'hide')
          : rangeEdit(course, {
              kind,
              start: num('lo'),
              end: num('hi'),
              value: kind === 'width' ? num('width') : kind === 'surface' ? get('preset').value : null,
              all: kind !== 'lock' && get('all').value === 'all',
            })
        return {
          edits: [...previous, edit],
          object: object && kind,
          position: object ? undefined : (num('lo') + num('hi')) / 2,
        }
      })
    get('undo').onclick = () =>
      run(() => ({ edits: previous.slice(0, -1), redo: [previous.at(-1), ...redo] }))
    get('redo').onclick = () => run(() => ({ edits: [...previous, redo[0]], redo: redo.slice(1) }))
    get('reset').onclick = () => run(() => ({ edits: [], redo: previous }))
    async function choices() {
      if (!root.open) return
      get('refresh').disabled = true
      get('other').replaceChildren(new Option('Choose a saved copy', ''))
      const choices = await listCourses().catch(() => [])
      if (serial !== token) return
      for (const c of choices) if (c.hasEdits) get('other').add(new Option(c.name, c.id))
    }
    get('other').onchange = () => (get('refresh').disabled = !get('other').value)
    root.ontoggle = choices
    choices()
    get('refresh').onclick = () =>
      run(async () => {
        const saved = await loadCourse(get('other').value)
        if (!saved) throw Error('Saved copy unavailable.')
        const edits = rebaseEdits(saved, course)
        const release = (c) => c.pack?.version ?? c.roadDate ?? 'unknown'
        const prompt =
          'Source ' +
          release(saved) +
          ' → ' +
          release(course) +
          '\nReplace ' +
          previous.length +
          ' draft corrections' +
          (previous.length ? ' (' + previous.map((e) => describe(e)).join(', ') + ')' : '') +
          ' with ' +
          edits.length +
          ' saved corrections?\n' +
          edits.map((e, i) => describe(saved.corrections.edits[i], saved) + ' → ' + describe(e)).join('\n') +
          '\nThis previews a new copy. The saved stage stays unchanged.'
        if (signal.aborted || !confirm(prompt)) return
        return { edits, redo: [] }
      })
  }
}
