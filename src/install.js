import { icon } from './ui.js'
import './install.css'

// The single-file edition already has its own offline loader, even on HTTPS.
const hosted = import.meta.env.PROD && !globalThis.rallyFiles && location.protocol !== 'file:'
let installed = false, prompt, workers, registration, state = 'checking', percent = 0
const labels = {
  checking: 'Checking offline files…',
  saving: 'Saving game for offline play',
  ready: 'Ready offline',
  failed: 'Offline download incomplete',
  unsupported: 'Offline storage unavailable',
}
function refresh() {
  const button = document.querySelector('#install')
  if (!button) return
  const label = installed ? 'Offline' : 'Install'
  button.querySelector('span').textContent = label
  button.title = (installed ? 'Offline play' : 'Install and play offline') + ' · ' + labels[state]
  button.setAttribute('aria-label', button.title)
  button.dataset.state = state
  const panel = document.querySelector('#offline-panel')
  if (!panel) return
  panel.dataset.state = state
  panel.querySelector('[role=status]').textContent = labels[state] + (state === 'saving' && percent ? ' · ' + percent + '%' : '')
  const progress = panel.querySelector('progress')
  progress.hidden = state !== 'saving'
  progress.value = percent
  panel.querySelector('#retry-download').hidden = state !== 'failed'
  panel.querySelector('#install-app').hidden = installed || !prompt
  panel.querySelector('#install-help').hidden = installed || !!prompt
  panel.querySelector('#offline-note').textContent = {
    checking: 'Keep the game open while it checks your device.',
    saving: 'Keep the game open and connected. The first download uses about 70 MB of storage.',
    ready: registration?.waiting ? 'Update downloaded. Close all game tabs and reopen to use it.' :
      'Race all six stages and build Turini courses without a connection. Live maps and place search need internet.',
    failed: 'Connect to the internet and check for free space, then retry. Online play is still available.',
    unsupported: 'Open the HTTPS site in a browser that supports service workers and allows site storage.',
  }[state]
}
function update(next, value = 0) {
  state = next
  percent = value
  refresh()
}

async function register() {
  update('checking')
  if (!isSecureContext || !workers) return update('unsupported')
  try {
    // The active worker can still serve the game when an update check fails offline.
    const reg = await workers.register('/sw.js', { updateViaCache: 'none' })
      .catch(() => workers.getRegistration('/'))
    if (!reg) return update('failed')
    registration = reg
    function check() {
      if (reg.active?.state === 'activated') reg.active.postMessage('rally-check')
    }
    function watch() {
      const worker = reg.installing || reg.active
      if (!worker) return update('failed')
      if (!reg.active) update('saving')
      if (worker.state === 'activated') return check()
      worker.onstatechange = () => {
        // A rejected install can still be reg.installing during this event.
        if (worker.state === 'redundant' && !reg.active) return update('failed')
        if (worker.state === 'activated' || worker.state === 'redundant') check()
        if (worker.state === 'installed' && reg.active) refresh()
      }
    }
    reg.onupdatefound = watch
    watch()
    if (reg.installing && reg.active) check()
  } catch {
    update('failed')
  }
}

export function setupOffline() {
  if (!hosted) return
  installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    prompt = event
    refresh()
  })
  window.addEventListener('appinstalled', () => {
    installed = true
    prompt = null
    refresh()
  })
  try {
    workers = navigator.serviceWorker
  } catch {
    // Some browser privacy settings block access to the service worker API.
    return update('unsupported')
  }
  workers?.addEventListener('message', ({ data, source }) => {
    if (data?.type === 'rally-progress' && source === (registration?.active || registration?.installing) &&
        source?.state !== 'redundant')
      update('saving', Math.min(99, Math.floor(100 * data.saved / data.total)))
    if (source !== registration?.active) return
    if (data?.type === 'rally-ready') update('ready')
    if (data?.type === 'rally-error') update('failed')
  })
  window.addEventListener('online', () => { if (state === 'failed') register() })
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

export function installButton(tools, modal) {
  if (!hosted) return
  const button = document.createElement('button')
  button.id = 'install'
  button.innerHTML = icon('Download', 19) + '<span></span>'
  tools.prepend(button)
  refresh()
  button.onclick = () => {
    const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    modal(installed ? 'Offline play' : 'Install & offline', `
      <div id="offline-panel">
        <b role="status"></b>
        <progress max="100" aria-label="Game download"></progress>
        <p id="offline-note"></p>
        <button class="setup-action" id="retry-download">Retry download</button>
        <button class="primary" id="install-app">Install Relate Rally ${icon('Download')}</button>
        <div id="install-help"><h3>Add to Home Screen</h3>
          <p>${apple ? 'Open in Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>. Enable <b>Open as Web App</b> if shown, then tap <b>Add</b>.' :
            'In Chrome, open the browser menu and choose <b>Install app</b> or <b>Add to Home screen</b>. If the game is already installed, open its icon.'}</p></div>
        ${installed ? '' : '<p class="copy">Open the home-screen icon once while online and check for <b>Ready offline</b> there before disconnecting.</p>'}
      </div>`)
    document.querySelector('#retry-download').onclick = register
    document.querySelector('#install-app').onclick = async () => {
      const event = prompt
      if (!event) return
      prompt = null
      try {
        await event.prompt()
      } catch {
        // A dismissed or expired prompt still leaves the browser menu available.
      }
      refresh()
    }
    refresh()
  }
}
