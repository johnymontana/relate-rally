import { materials as roadMaterials } from './materials.js'
import * as T from 'three'
import { icon, button, prefs, clock, esc, save, distance } from './ui.js'
import { Drive, courseGeo, Road, blend, wrap, clamp } from './drive.js'
import { buildGraph } from './graph/index.js'
import { setupFields } from './graph/telemetry.js'
import { screen, vehicle, low, canvasTexture } from './graphics.js'
import { world } from './world.js'
import { StageClock } from './stage-clock.js'
import { motor, tyreAudio } from './sound.js'
import { Driver, gamepad, keyboard, tick, idle } from './controls.js'
import { motionSteering, hapticFeedback } from './motion.js'
import { openSettings } from './settings.js'
import { mountPads } from './pads.js'
import { instruments, debrief } from './instruments.js'
import './race.css'

const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
const cameras = ['Chase', 'Far chase', 'Hood']
function hud(name, graph) {
  return `<div class="drive-hud">
    <div class="stage-time"><small>${esc(name)}</small><strong id="time">00:00.000</strong><span id="best"></span></div>
    <div class="pace"><div id="turn"></div><small id="meters"></small><small id="pace-context" hidden></small><div id="after"></div></div>
    <div class="race-tools">${button('respawn', 'Reset car (R)', 'RotateCcw')}${button('cam', 'Camera (C)', 'Camera')}${button('pause', 'Pause (Esc)', 'Pause')}</div>
    <span id="surface"></span>
    <small class="tool-tip" hidden></small>
    <small class="touch-help" hidden>Hold Gas to start · Slide to steer</small>
    <div class="readout">
    <div class="contact"><b id="tyres"></b><b id="grip"></b></div>
    <div class="dial"><b id="gear">1</b><strong id="kmh">0</strong> <small id="speed-unit">${prefs.units === 'km' ? 'KM/H' : 'MPH'}</small></div>
    <div class="tach"><div></div></div>
    <div class="axes"><i id="brake-meter"></i><i id="gas-meter"></i><b id="balance"></b></div></div>
    <div class="map-hud"><canvas id="mini" width="440" height="440"></canvas><span id="remaining">${distance(graph.length)} left</span></div>
    <span class="progress-rail"><i></i></span>
    <div class="signal"></div>
    <div class="start-help"><b>WASD</b> or <b>↑ ← ↓ →</b> Drive &nbsp; <b>Space</b> Handbrake</div>
    <div class="pads-root"></div>
    <div class="shade" hidden></div></div>`
}
function minimap(canvas, city) {
  const ctx = canvas.getContext('2d')
  const path = new Path2D()
  path.moveTo(0, -14)
  path.lineTo(10, 10)
  path.lineTo(0, 5)
  path.lineTo(-10, 10)
  path.closePath()
  return (road, s, d, theta) => {
    const car = road.point(s, d)
    ctx.setTransform(2, 0, 0, 2, 220, 270)
    ctx.clearRect(-110, -135, 220, 220)
    ctx.save()
    ctx.rotate(-theta)
    ctx.scale(0.73, 0.73)
    if (city) {
      ctx.globalAlpha = .84
      ctx.drawImage(city.canvas, city.left - car.x, city.top - car.z)
      ctx.globalAlpha = 1
    }
    ctx.beginPath()
    let ice, previous
    for (let m = Math.max(0, s - 150); m <= Math.min(s + 260, road.length); m += 3) {
      const p = road.at(m)
      ctx.lineTo(p.x - car.x, p.z - car.z)
      if (p.surface === 'ice') {
        ice ??= new Path2D()
        if (previous?.surface !== 'ice') ice.moveTo(p.x - car.x, p.z - car.z)
        else ice.lineTo(p.x - car.x, p.z - car.z)
      }
      previous = p
    }
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.lineWidth = 11
    ctx.strokeStyle = '#080b12c4'
    ctx.stroke()
    ctx.lineWidth = 5
    ctx.strokeStyle = '#f6f6fc'
    ctx.stroke()
    if (ice) {
      ctx.strokeStyle = '#58dbff'
      ctx.stroke(ice)
    }
    ctx.restore()
    ctx.fillStyle = '#fd2736'
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 2
    ctx.stroke(path)
    ctx.fill(path)
  }
}
function effects(scene, winter) {
  const t = canvasTexture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 62)
    g.addColorStop(0, '#fff')
    g.addColorStop(0.53, '#ffffff66')
    g.addColorStop(1, '#fff0')
    c.fillStyle = g
    c.fillRect(0, 0, 128, 128)
  })
  const size = 30
  const clouds = Array.from({ length: size }, () => {
    const puff = new T.Sprite(
      new T.SpriteMaterial({ map: t, transparent: true, depthWrite: false, color: winter ? 0xe2f4ff : 0xd4c4aa }),
    )
    scene.add(puff)
    puff.visible = false
    return puff
  })
  let i = 0
  return (car, p, braking, dt) => {
    const loose = roadMaterials[p.surface].loose
    const active = (car.off || braking || loose || Math.abs(car.v) > 2.65) && Math.abs(car.u) > 5
    if (active)
      for (let side of [-1, 1]) {
        const cloud = clouds[i++ % size]
        cloud.position.set(
          p.x + side * 0.83 * Math.cos(car.heading) - 1.4 * Math.sin(car.heading),
          p.y + 0.2,
          p.z + side * 0.83 * Math.sin(car.heading) + 1.4 * Math.cos(car.heading),
        )
        cloud.visible = true
        cloud.scale.setScalar(0.4)
        cloud.material.opacity = car.off || loose ? 0.28 : 0.16
      }
    for (const c of clouds)
      if (c.visible) {
        c.material.opacity -= dt * 0.45
        c.visible = c.material.opacity > 0
        c.position.y += dt * 1.18
        c.scale.addScalar(dt * 4.6)
      }
  }
}
function createCamera(camera, road) {
  const compact = matchMedia('(any-pointer: coarse), (max-width: 900px)')
  let orbit, grade
  return (p, car, dt, reset) => {
    const near = prefs.camera === 0,
      hood = prefs.camera === 2
    // Leave the lower band clear for the touch instruments.
    const clearance = compact.matches && !hood ? clamp((camera.aspect - 0.45) * 2, 0.25, 1) : 0
    const back = hood ? -1 : (near ? 6.25 : 9.3) + clearance * 0.92
    const height = hood ? 1.26 : near ? 2.67 : 4.25
    const heading = p.h + wrap(car.heading - p.h) * (hood ? 1 : 0.52 + prefs.motion * 0.36)
    if (reset) {
      orbit = heading
      grade = p.slope
    }
    orbit += wrap(heading - orbit) * (1 - Math.exp(-dt * (hood ? 38 : 6 + 6 * prefs.motion)))
    grade = blend(grade, p.slope, 1 - Math.exp(-dt * 9))
    const shake = car.impact * 0.068 + (roadMaterials[p.surface].shake * Math.abs(car.u)) / 20
    const y = p.y + height - back * Math.sin(grade) + (Math.random() - 0.5) * shake * prefs.motion
    camera.position.set(p.x - Math.sin(orbit) * back, y, p.z + Math.cos(orbit) * back)
    const ahead = road.at(car.s + 13)
    const look = hood ? 0 : clamp(wrap(ahead.h - orbit) * 0.085, -0.12, 0.12)
    const angle = orbit + look
    camera.rotation.set(
      grade - (hood ? 0.062 : near ? 0.174 : 0.215) - clearance * 0.038,
      -angle,
      Math.atan(p.bank) * (hood ? 1 : 0.25) + car.roll * 0.25 * prefs.motion,
      'YXZ',
    )
    const fov = (near ? 57 : 60) + Math.abs(car.u) * 0.3 * prefs.motion
    camera.fov = clamp(fov * Math.max(1, 1 / Math.sqrt(camera.aspect)), 55, 92)
    camera.updateProjectionMatrix()
  }
}

export async function race(view, course, back, loading) {
  const geo = courseGeo(course)
  loading('Building stage in Relate')
  await frame()
  const graph = await buildGraph({
    id: course.id,
    name: course.name,
    surface: course.surface,
    surfaceSpans: course.surfaceSpans,
    points: geo.points,
    pilot: course.pilot,
    facts: course.facts,
    context: course.context,
    manifest: course.manifest,
  }, prefs)
  const road = new Road(graph, course.surface, prefs.handlingV2)
  const car = new Drive(road, prefs.livery)
  loading('Loading terrain')
  await frame()
  const screenRoot = document.createElement('div')
  screenRoot.className = 'racing'
  view.append(screenRoot)
  const { scene, camera, renderer, close, software } = screen(screenRoot)
  const winter = course.id === 'pikes'
  camera.far = winter ? 3500 : course.id === 'malmo' ? 2100 : low() ? 475 : 775
  let model, sound, environment
  try {
    ;[model, environment] = await Promise.all([vehicle(prefs.livery), world(scene, road, geo, course)])
    scene.add(model.root)
    sound = await motor()
  } catch (e) {
    graph.close()
    close()
    throw e
  }
  const scrub = tyreAudio()
  const setCam = createCamera(camera, road),
    smoke = effects(scene, winter)
  screenRoot.insertAdjacentHTML('beforeend', hud(course.name, graph))
  const $ = (s) => screenRoot.querySelector(s)
  const timer = $('#time'),
    speed = $('#kmh'),
    showInstruments = instruments(screenRoot, graph),
    tach = $('.tach div'),
    gear = $('#gear'),
    track = $('.progress-rail i'),
    signal = $('.signal'),
    terrainLabel = $('#surface'),
    remain = $('#remaining')
  const smallMap = matchMedia('(orientation: landscape) and (max-height: 570px), (max-height: 440px)')
  const map = minimap($('#mini'), course.city),
    help = $('.start-help'),
    overlay = $('.shade')
  const keys = new Set(),
    driver = new Driver(prefs),
    feedback = hapticFeedback(),
    events = new AbortController()
  const listen = (el, ev, func) => el.addEventListener(ev, func, { signal: events.signal })
  let pads,
    sensor,
    coach,
    connected = false,
    previousButtons = []
  let timing = new StageClock(graph.splits),
    mixed = false,
    fallback = false,
    calibrating = false,
    dropped = 0,
    stalls = 0,
    tipTimer,
    holdTimer,
    holdPointer,
    shiftUntil = 0,
    scaled = false,
    poorFrames = 0
  let pause = false,
    complete = false,
    cd = 3.05,
    last = 0,
    snap = true,
    launched = false,
    hintTime = 0,
    alive = true
  function bestTime() {
    $('#best').textContent = graph.best ? 'PB  ' + clock(graph.best) : 'Time trial'
  }
  function changeCamera() {
    prefs.camera = (prefs.camera + 1) % 3
    save()
    snap = true
    toolTip(cameras[prefs.camera])
  }
  function toolTip(message) {
    const tip = $('.tool-tip')
    clearTimeout(tipTimer)
    tip.textContent = message
    tip.hidden = false
    tipTimer = setTimeout(() => { tip.hidden = true }, 1500)
  }
  function cancelHold() {
    clearTimeout(holdTimer)
    holdPointer = undefined
    $('#respawn').classList.remove('holding')
  }
  function clearInput() {
    cancelHold()
    showInstruments.silence()
    scrub.update('')
    keys.clear()
    pads?.clear()
    calibrating = false
    sensor?.stop()
    sensor = null
    driver.clear()
    $('#balance').style.left = '50%'
    $('.touch-help').hidden = true
    feedback.clear()
  }
  function activeSetup() {
    return fallback ? { ...prefs, mode: 'pad' } : prefs
  }
  function attachPads() {
    pads?.destroy()
    pads = mountPads($('.pads-root'), activeSetup(), (input, time) => {
      if (pause) return
      if (input.gas || input.brake || input.side || input.hand || input.shift || input.reverse) coach?.device('touch')
      driver.send('touch', input, time)
    }, (reason) => {
      if (alive && launched && !pause) menu(false, false, null, reason)
    })
  }
  function monitorTilt(onReady) {
    if (prefs.mode !== 'tilt' || fallback) return
    sensor = motionSteering(
      prefs,
      (side) => driver.send('tilt', { side }),
      () => {
        if ((!pause || calibrating) && alive)
          menu(false, false, null, 'Motion lost. Re-centre or switch to thumb steering.', true)
      },
      window,
      onReady,
    )
  }
  function stopCoach() {
    coach?.cancel()
    coach = null
  }
  function startCoach() {
    stopCoach()
    coach = graph.telemetry(activeSetup())
  }
  function configure() {
    const before = { ...prefs }
    openSettings(() => {
      if (!alive) return
      if (prefs.mode !== before.mode) fallback = false
      const changed = [...setupFields, 'telemetry']
      if (launched && setupFields.some((key) => before[key] !== prefs[key])) mixed = true
      if (!launched) startCoach()
      else if (changed.some((key) => before[key] !== prefs[key])) stopCoach()
      $('#speed-unit').textContent = prefs.units === 'km' ? 'KM/H' : 'MPH'
      attachPads()
      snap = true
    }, true)
  }
  function reset() {
    if (pause || complete || cd > 0) return
    car.reset(car.s)
    showInstruments.reset(car.s)
    coach?.reset()
    clearInput()
    monitorTilt()
    snap = true
    if (launched) {
      timing.charge('reset', car.s)
      hintTime = timing.raw + 1.5
      signal.textContent = 'Reset +3 s'
    }
  }
  function restart() {
    car.reset()
    showInstruments.reset()
    clearInput()
    startCoach()
    monitorTilt()
    bestTime()
    timing = new StageClock(graph.splits)
    mixed = false
    dropped = stalls = shiftUntil = 0
    cd = 3.05
    launched = false
    complete = false
    pause = false
    hintTime = 0
    last = 0
    snap = true
    overlay.hidden = true
    help.hidden = false
  }
  function resume() {
    if (complete || calibrating) return
    clearInput()
    function release() {
      calibrating = false
      pause = false
      last = performance.now()
      overlay.hidden = true
    }
    if (prefs.mode !== 'tilt' || fallback) return release()
    // Do not roll unattended while waiting for permission or a live sensor.
    calibrating = true
    $('#resume').textContent = 'Hold still · waiting for tilt'
    $('#resume').disabled = true
    $('#setup-race').disabled = true
    monitorTilt(release)
  }
  function menu(finished = false, best = false, report = null, reason = '', motionLost = false) {
    pause = true
    clearInput()
    sound.update(0, 0, true)
    overlay.hidden = false
    const ledger = timing.penalties.map((item) =>
      '<li>' + (item.kind === 'limit' ? 'Course limit' : item.kind === 'reset' ? 'Reset' : 'Barrier') +
      ' at ' + distance(item.distance) + ' +' + item.seconds + ' s</li>').join('')
    overlay.innerHTML = `<div class="pit">
      <small>${esc(course.name)}</small>
      <h2>${finished ? 'Stage complete' : 'Paused'}</h2>
      ${
        finished
          ? `<p class="result">${clock(timing.total)}</p><div>${best ? 'New personal best' : 'Personal best ' + clock(graph.best)}</div>
      <p class="split-times">Driving ${clock(timing.raw)} · Penalties +${timing.added} s<br>
       ${timing.sectors.map((v, i) => 'S' + (i + 1) + ' ' + clock(v)).join(' / ')}<br>
       ${prefs.handlingV2 ? 'Revised' : 'Classic'} · ${mixed ? 'Mixed setup' : esc(prefs.profile)}
       ${dropped ? '<br>Frame stalls · ' + dropped.toFixed(2) + ' s outside simulation' : ''}</p>
       ${ledger ? '<details><summary>Penalties (' + timing.penalties.length + ')</summary><ol>' + ledger + '</ol></details>' : ''}
       ${debrief(report)}`
          : `<p>${esc(reason || 'Stop and release gas before selecting R/D. Hold reset to recover. Resume centres tilt.')}</p>
      <button id="resume" class="primary">${motionLost ? 'Re-centre and resume' : 'Resume'} ${icon('Play')}</button>
      ${motionLost ? '<button id="use-pad">Use thumb pad this stage</button>' : ''}
      ${fallback ? '<button id="retry-tilt">Retry tilt</button>' : ''}
      <button id="setup-race">${icon('Settings', 19)} Driving settings</button>`
      }
      <button id="restart">${icon('RotateCcw', 19)} Restart stage</button>
      <button id="exit">${icon('ArrowLeft', 20)} Exit to menu</button></div>`
    if (!finished) {
      $('#resume').onclick = resume
      if (motionLost) $('#use-pad').onclick = () => {
        clearInput()
        fallback = prefs.mode === 'tilt'
        if (launched) {
          mixed = true
          stopCoach()
        } else startCoach()
        attachPads()
        resume()
      }
      if (fallback) $('#retry-tilt').onclick = () => {
        fallback = false
        if (launched) {
          mixed = true
          stopCoach()
        } else startCoach()
        attachPads()
        resume()
      }
      $('#setup-race').onclick = configure
    }
    $('#restart').onclick = restart
    $('#exit').onclick = back
  }
  function toggle() {
    if (!complete) pause ? resume() : menu()
  }
  async function finish() {
    complete = true
    pause = true
    clearInput()
    sound.update(0, 0, true)
    const best = await graph.finish(timing.total, timing.splits, { settings: activeSetup(), mixed }).catch(() => false)
    if (!alive) return
    const report = await coach?.finish(timing.total).catch(() => null)
    if (alive) menu(true, best, report)
  }
  $('#cam').onclick = changeCamera
  const recovery = $('#respawn')
  recovery.setAttribute('aria-label', 'Hold to reset car (+3 s)')
  listen(recovery, 'pointerdown', (e) => {
    if (pause || complete || cd > 0 || e.button !== 0 || holdPointer != null) return
    holdPointer = e.pointerId
    recovery.setPointerCapture(holdPointer)
    recovery.classList.add('holding')
    holdTimer = setTimeout(reset, 450)
  })
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    listen(recovery, event, (e) => {
      if (e.pointerId !== holdPointer) return
      cancelHold()
      if (event === 'pointerup') toolTip('Hold to reset +3 s')
    })
  }
  listen(recovery, 'click', (e) => { if (e.detail === 0 && !e.pointerType) reset() })
  $('#pause').onclick = toggle
  const bindings = new Set([
    'KeyA',
    'KeyD',
    'KeyW',
    'KeyS',
    'ArrowRight',
    'ArrowLeft',
    'ArrowUp',
    'ArrowDown',
    'Space',
    'KeyQ',
    'KeyE',
    'KeyV',
  ])
  const modal = document.getElementById('modal')
  listen(window, 'keydown', (e) => {
    if (modal.open || e.metaKey || e.ctrlKey || e.altKey) return
    if (!pause && bindings.has(e.code)) e.preventDefault()
    if (e.repeat) return
    if (['Escape', 'KeyP'].includes(e.code)) toggle()
    else if (!pause) {
      if (e.code === 'KeyC') changeCamera()
      if (e.code === 'KeyR') reset()
      if (bindings.has(e.code)) {
        keys.add(e.code)
        coach?.device('keyboard')
        driver.send('keys', keyboard(keys, e.code), e.timeStamp)
      }
    }
  })
  listen(window, 'keyup', (e) => {
    if (keys.delete(e.code)) driver.send('keys', keyboard(keys), e.timeStamp)
  })
  listen(window, 'blur', () => {
    if (!pause || calibrating) menu()
  })
  listen(document, 'visibilitychange', () => {
    if (document.hidden && (!pause || calibrating)) menu()
  })
  function pollGamepad() {
    if (complete || document.hidden) return
    let pad
    try {
      pad = navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard')
    } catch {
      // An embedding site can disable the Gamepad API.
    }
    if (!pad) {
      if (connected) driver.send('gamepad', idle())
      connected = false
      previousButtons = []
      return
    }
    const state = gamepad(pad, prefs, previousButtons)
    previousButtons = state.pressed
    connected = true
    if (state.pause && !modal.open && document.hasFocus()) toggle()
    if (pause) return
    if (Object.values(state.input).some(Boolean)) coach?.device('gamepad')
    driver.send('gamepad', state.input)
  }
  function updateHUD(input, time) {
    const metric = prefs.units === 'km'
    speed.textContent = Math.round(Math.hypot(car.u, car.v) * (metric ? 3.6 : 2.23694))
    gear.textContent = car.reverse ? 'R' : car.gear
    gear.classList.toggle('rejected', time < shiftUntil)
    tach.style.clipPath = 'inset(0 ' + (100 - 100 * car.rpm / 8100) + '% 0 0)'
    tach.parentElement.classList.toggle('shift', prefs.manual && car.rpm >= 7350 && car.gear < 6)
    timer.textContent = clock(timing.total)
    track.style.width = (100 * car.s) / road.length + '%'
    pads.display(car, input)
    const axle = showInstruments(car, input, time, launched)
    scrub.update(axle, roadMaterials[road.surfaceAt(car.s)].loose)
    const surface = road.surfaceSpans.length > 1 ? ' · ' + road.surfaceAt(car.s) : ''
    const street = course.city?.streets.findLast(([m]) => car.s >= m)
    const elevation = winter ? geo.alt + road.at(car.s).y : 0
    const at = winter
      ? metric ? Math.round(elevation) + ' m' : Math.round(elevation * 3.28084) + ' ft'
      : street?.[1]
    if (winter && terrainLabel.dataset.altitude !== at) terrainLabel.dataset.altitude = at
    remain.textContent = distance(road.length - car.s) + ' left' + surface + (at ? ' · ' + at : '')
    if (!smallMap.matches) map(road, car.s, car.d, car.heading)
    if (hintTime <= timing.raw)
      signal.textContent = cd > 0 ? Math.ceil(Math.min(3, cd)) : !launched ? 'GO' : timing.raw < 0.76 ? 'GO' : ''
    signal.classList.toggle('hint', hintTime > timing.raw)
    help.hidden = launched || cd > 0
    const touchHelp = $('.touch-help')
    touchHelp.hidden = help.hidden
    if (!help.hidden) {
      const steerTip = { tilt: 'Tilt to steer', wheel: 'Turn the rim', arrows: 'Hold arrows', pad: 'Slide to steer' }
      touchHelp.textContent = 'Hold Gas to start · ' + steerTip[activeSetup().mode]
    }
  }
  function draw(time) {
    if (!alive || complete) return
    pollGamepad()
    if (pause) return
    const frameTime = last ? Math.max(0, (time - last) * 0.001) : 0
    const dt = Math.min(0.25, frameTime)
    if (launched) {
      dropped += frameTime - dt
      stalls = frameTime > 0.5 ? stalls + 1 : 0
      if (stalls >= 3 && !software) {
        stalls = 0
        menu(false, false, null, 'Rendering stalled. Resume when the device is ready.')
        return
      }
    }
    last = time
    cd -= frameTime
    let hit = false
    driver.advance(time, dt, (state, boundary) => {
      // Each substep sees only controls available at its own timestamp.
      if (cd + (time - boundary) / 1000 > 0) return
      if (!launched && !state.gas) return
      launched = true
      const wasReverse = car.reverse
      car.step(state, tick, prefs)
      const gate = timing.splits.length
      const contact = timing.step(car, prefs.handlingV2)
      coach?.sample(car, state, contact)
      const messages = []
      if (contact) {
        messages.push((car.contactKind === 'limit' ? 'Course limit' : 'Barrier') + ' +2 s')
        hit = true
      }
      if (car.shiftRejected) {
        shiftUntil = time + 600
        toolTip('Shift rejected')
      }
      if (state.reverse && wasReverse === car.reverse) messages.push('Stop and release gas')
      if (gate < timing.splits.length) {
        const previous = graph.bestSplits?.[gate]
        const delta = timing.total - previous
        const result = previous ? (delta < 0 ? '−' : '+') + Math.abs(delta).toFixed(2) + ' s' : clock(timing.total)
        messages.push('Split ' + (gate + 1) + ' ' + result)
      }
      if (messages.length) {
        signal.textContent = messages.join(' · ')
        hintTime = timing.raw + (gate < timing.splits.length ? 2.2 : 1)
      }
      return car.s < road.length
    })
    const input = driver.value
    updateHUD(input, time)
    if (launched && prefs.haptics) feedback.update(car, road.surfaceAt(car.s), time, hit)
    sound.update(!launched && input.gas ? 4150 : car.rpm, +input.gas, false, showInstruments.voice.speaking)
    // Avoid rendering an identical start scene while waiting for throttle.
    if (!launched && !snap) return
    if (launched && prefs.quality === 'auto' && !scaled) {
      if (frameTime > 0.05) poorFrames++
      else poorFrames = Math.max(0, poorFrames - 1)
      if (software || poorFrames >= 16) {
        scaled = true
        renderer.setPixelRatio(software ? Math.min(1, 520 / screenRoot.clientWidth) : 0.8)
        if (software) renderer.shadowMap.enabled = false
      }
    }
    const p = road.point(car.s, car.d)
    model.root.position.set(p.x, p.y + 0.018, p.z)
    model.root.rotation.set(p.slope, -car.heading, Math.atan(p.bank), 'YXZ')
    model.animate(car, input.brake || input.hand)
    environment(car.s, dt)
    smoke(car, p, input.hand || car.lock > 0.2 || car.spinSlip > 0.25, dt)
    setCam(p, car, dt, snap)
    snap = false
    renderer.render(scene, camera)
    if (car.s >= road.length) finish()
  }
  listen(window, 'resize', () => {
    snap = true
    scaled = false
    poorFrames = 0
  })
  attachPads()
  startCoach()
  monitorTilt()
  bestTime()
  draw(0)
  view.querySelector('.loading')?.remove()
  renderer.setAnimationLoop(draw)
  return () => {
    alive = false
    events.abort()
    stopCoach()
    clearInput()
    pads.destroy()
    clearTimeout(tipTimer)
    scrub.stop()
    sound.stop()
    graph.close()
    close()
    screenRoot.remove()
  }
}
