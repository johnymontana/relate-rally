import { availablePlan, bundled, loadAerial } from './geo/aerial.js'
const kib = (bytes) => Math.ceil(bytes / 1024) + ' KiB'
const mib = (bytes) => (bytes / 1048576).toFixed(1) + ' MiB'

export function aerialControl(root, course, apply, locked) {
  let plan = availablePlan(course)
  root.hidden = !plan && !course.aerial
  if (root.hidden) return
  const find = (key) => root.querySelector('[data-aerial-' + key + ']')
  const button = find('toggle'),
    info = find('info'),
    status = find('status'),
    limit = find('limit')
  const included = course.aerial
  let pending
  function refresh(note = '') {
    limit.disabled = !!pending
    limit.parentElement.hidden = !!included
    status.textContent = note
    if (included) {
      info.textContent = included.ids.length + ' tiles in use · included with this save.'
      button.textContent = 'Remove aerial detail'
      button.disabled = false
      return
    }
    plan = availablePlan(course)
    const over = plan.transfer > Number(limit.value) * 1024
    const cost = bundled
      ? 'Embedded · ' + kib(plan.transfer) + ' to read'
      : kib(plan.transfer) + ' to download'
    info.textContent =
      plan.tiles.length +
      ' tiles · ' +
      plan.hits +
      ' cached · ' +
      cost +
      ' · ' +
      mib(plan.decoded) +
      ' decoded · ' +
      mib(plan.texture) +
      ' texture with mipmaps.'
    button.textContent = pending ? 'Cancel loading' : 'Add aerial detail'
    button.disabled = !pending && over
    if (!pending && over) status.textContent = 'Over the read limit. Raise it or keep the standard view.'
  }
  function stop() {
    if (!pending) return
    const current = pending
    pending = null
    clearTimeout(current.timer)
    current.abort()
  }
  limit.onchange = () => refresh()
  button.onclick = async () => {
    if (locked()) return
    if (included) return apply(null)
    if (pending) {
      stop()
      refresh('Cancelled. Verified tiles can be reused.')
      return
    }
    const job = new AbortController()
    pending = job
    const progress = (done, total) => {
      if (pending === job)
        status.textContent =
          done === total ? 'Preparing terrain texture…' : kib(done) + ' of ' + kib(total) + ' read'
    }
    refresh('Checking local space…')
    job.timer = setTimeout(() => {
      if (job !== pending) return
      stop()
      refresh('Timed out. Try again or keep the standard view.')
    }, 30000)
    try {
      const storage = await navigator.storage?.estimate?.().catch(() => null)
      job.signal.throwIfAborted()
      if (storage && storage.quota - storage.usage < plan.decoded)
        throw Error('Low storage. Keep standard detail or free space and retry.')
      const result = await loadAerial(plan, {
        limit: Number(limit.value) * 1024,
        signal: job.signal,
        progress,
      })
      if (job !== pending || locked()) return
      stop()
      apply(result)
    } catch (error) {
      if (job !== pending) return
      stop()
      refresh(
        error.name === 'QuotaExceededError'
          ? 'Storage is full. Using standard detail.'
          : /^(Tile service|Aerial release|Low storage)/.test(error.message)
            ? error.message
            : 'Tiles unavailable. Using standard detail. Retry to resume.',
      )
    }
  }
  refresh()
  return () => {
    stop()
    button.onclick = limit.onchange = null
  }
}
