import { icon } from './ui.js'
import { displaced, padLayout, touchInput } from './pad-model.js'
import './pads.css'

const controls = {
  pad: [
    'Drag left or right to steer',
    `
    <span class="pad-track">${icon('ChevronLeft', 21, 3)}<i></i>${icon('ChevronRight', 21, 3)}</span>
    <span class="pad-grip"><i></i></span>
    <span class="pad-caption">Steer</span>`,
  ],
  wheel: [
    'Turn the wheel to steer',
    `
    <svg class="pad-rim" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" stroke-width="7"/>
      <path fill="currentColor" d="M7 39L50 42 93 39V49L64 54 56 91H44L36 54 7 49Z"/>
      <circle cx="50" cy="50" r="14" fill="#11131a"/>
      <path stroke="var(--red)" stroke-width="10" d="M45 8H55"/>
      <circle cx="50" cy="50" r="5" fill="var(--red)"/>
    </svg>`,
  ],
  left: ['Steer left', icon('ChevronLeft', 36, 3)],
  right: ['Steer right', icon('ChevronRight', 36, 3)],
  hand: [
    'Handbrake',
    `
    <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="2">
      <circle cx="14" cy="14" r="8.5"/>
      <path d="M5 5Q-2 14 5 23M23 5Q30 14 23 23M14 10V15M14 18v.2"/>
    </svg>`,
  ],
  reverse: ['Toggle reverse', '<span class="pad-r">R</span><span class="pad-d">D</span>'],
  shiftDown: ['Downshift', '−'],
  shiftUp: ['Upshift', '+'],
  gas: ['Accelerate', '<i class="pad-fill"></i><i class="pad-ticks"></i><span>Gas</span>'],
  brake: ['Brake', '<i class="pad-fill"></i><i class="pad-ticks"></i><span>Brake</span>'],
  rocker: [
    'Slide up to accelerate, down to brake',
    `
    <i class="pad-fill"></i><span>Gas</span><i class="pad-neutral"></i><span>Brake</span>`,
  ],
}

export function mountPads(root, settings, onChange = () => {}, onInterrupt) {
  const keys = {}
  const captures = new Map()
  const anchors = new Map()
  const events = new AbortController()
  const { signal } = events
  let input, bounds, width, height, boxes
  root.style.setProperty('--pad-opacity', settings.opacity ?? 0.8)
  root.classList.toggle('pad-precision', !!settings.precision)
  root.classList.toggle('pad-digital', settings.pedals === 'buttons')

  function layout() {
    const w = root.clientWidth,
      h = root.clientHeight
    if (width === w && height === h) return
    const next = w && h ? padLayout(w, h, settings, root.hasAttribute('data-preview')) : null
    if (captures.size) {
      const rect = root.getBoundingClientRect()
      const held = [...captures.values()].map((button) => button.dataset.control)
      if (!displaced(boxes, next, held, rect.left - bounds.left, rect.top - bounds.top)) return
      clear()
      onInterrupt?.('Controls moved. Re-grip to continue.')
    }
    width = w
    height = h
    if (!next) return
    boxes = next
    input = touchInput(boxes, settings, width)
    for (const [control, { x, y, w, h }] of Object.entries(boxes)) {
      if (!keys[control]) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'pad-key'
        button.dataset.control = control
        button.setAttribute('aria-label', controls[control][0])
        button.innerHTML = controls[control][1]
        keys[control] = button
        root.appendChild(button)
      }
      const key = keys[control]
      key.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;`
      key.classList.toggle('compact', w < 55 || h < 80)
    }
    display({ reverse: keys.reverse.dataset.reverse === 'true' }, {})
  }

  function level(key, raw) {
    if (!key) return
    const value = Math.round((raw || 0) * 100) / 100
    if (key.dataset.value === String(value)) return
    key.dataset.value = value
    key.classList.toggle('pressed', value !== 0)
    key.style.setProperty('--pressure', value)
  }
  function show({ side = 0, gas, brake, hand }) {
    level(keys.pad, side)
    level(keys.wheel, side)
    level(keys.left, Math.max(-side, 0))
    level(keys.right, Math.max(side, 0))
    level(keys.gas, gas)
    level(keys.brake, brake)
    level(keys.rocker, gas - brake)
    level(keys.hand, hand ? 1 : 0)
  }
  function display(car, intent) {
    if (!keys.reverse) return
    const reverse = Boolean(car.reverse)
    if (keys.reverse.dataset.reverse !== String(reverse)) {
      keys.reverse.dataset.reverse = reverse
      keys.reverse.setAttribute('aria-pressed', reverse)
    }
    if (!captures.size) show(intent)
  }

  function publish(intent, time) {
    show(intent)
    onChange(intent, time)
  }
  function point(event) {
    // Map CSS transforms in a settings preview back to the same local space.
    return [
      ((event.clientX - bounds.left) * width) / bounds.width,
      ((event.clientY - bounds.top) * height) / bounds.height,
    ]
  }
  function release(id) {
    const button = captures.get(id)
    captures.delete(id)
    if (anchors.delete(id) && anchors.size)
      button.style.setProperty('--anchor', [...anchors.values()].at(-1))
    if (button.hasPointerCapture(id)) button.releasePointerCapture(id)
    if (![...captures.values()].includes(button)) button.classList.remove('held')
  }
  function end(event) {
    if (!captures.has(event.pointerId)) return
    release(event.pointerId)
    publish(input.end(event.pointerId), event.timeStamp)
    if (onInterrupt && event.type !== 'pointerup') {
      clear()
      onInterrupt('Touch lost. Re-grip to continue.')
    }
    if (!captures.size) layout()
  }
  function clear() {
    if (!captures.size) return
    for (const id of captures.keys()) release(id)
    publish(input.clear())
  }
  root.addEventListener(
    'pointerdown',
    (event) => {
      const button = event.target.closest('[data-control]')
      if (!button || event.button !== 0) return
      event.preventDefault()
      if (!captures.size) bounds = root.getBoundingClientRect()
      button.setPointerCapture(event.pointerId)
      captures.set(event.pointerId, button)
      button.classList.add('held')
      const [x, y] = point(event)
      if (button.dataset.control === 'pad' && settings.precision) {
        const anchor = x - boxes.pad.x + 'px'
        anchors.set(event.pointerId, anchor)
        button.style.setProperty('--anchor', anchor)
      }
      publish(input.start(event.pointerId, button.dataset.control, x, y), event.timeStamp)
    },
    { signal },
  )
  root.addEventListener(
    'pointermove',
    (event) => {
      if (!captures.has(event.pointerId)) return
      const samples = event.getCoalescedEvents?.()
      if (samples?.length) {
        for (const sample of samples) publish(input.move(event.pointerId, ...point(sample)), sample.timeStamp)
      } else publish(input.move(event.pointerId, ...point(event)), event.timeStamp)
    },
    { signal },
  )
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    root.addEventListener(type, end, { signal })
  root.addEventListener('contextmenu', (event) => event.preventDefault(), { signal })
  window.addEventListener('blur', clear, { signal })
  document.addEventListener('visibilitychange', clear, { signal })
  const observer = new ResizeObserver(layout)
  observer.observe(root)
  layout()
  return {
    clear,
    display,
    destroy() {
      observer.disconnect()
      events.abort()
      clear()
      root.replaceChildren()
    },
  }
}
