import assert from 'node:assert/strict'
import { test } from 'node:test'
import { displaced, padLayout, steer, touchInput } from './pad-model.js'

function setup(settings = {}) {
  const boxes = padLayout(390, 844, settings)
  const input = touchInput(boxes, settings, 390)
  const at = (key, x = 0.5, y = 0.5) => {
    const box = boxes[key]
    return [box.x + x * box.w, box.y + y * box.h]
  }
  const start = (id, control, ...pos) => input.start(id, control, ...at(control, ...pos))
  return { ...input, start, at }
}
const neutral = { side: 0, gas: 0, brake: 0, hand: false }

test('all layouts leave the gauge visible, with distinct targets at both adjustment limits', () => {
  const sizes = [
    [260, 180],
    [320, 568],
    [390, 844],
    [568, 320],
    [680, 275],
    [1024, 768],
    [1280, 1024],
  ]
  for (const [width, height] of sizes) {
    for (const mode of ['pad', 'wheel', 'arrows', 'tilt']) {
      for (const pedals of ['split', 'buttons', 'rocker']) {
        for (const leftHanded of [false, true]) {
          for (const [size, lift, inset] of [
            [0.8, 0, 0],
            [1, 0, 0],
            [1.25, 15, 8],
          ]) {
            const layout = padLayout(width, height, {
              mode,
              pedals,
              leftHanded,
              manual: true,
              size,
              lift,
              inset,
            })
            const boxes = Object.values(layout)
            const reserved = Math.min(width - 194, width < 350 ? 104 : 118)
            assert.ok(layout.shiftUp.x > layout.shiftDown.x)
            assert.equal(layout.hand.x > width / 2, !leftHanded)
            for (const [i, a] of boxes.entries()) {
              assert.ok(a.w >= 44 && a.h >= 44)
              assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height)
              assert.ok(a.x + a.w <= (width - reserved) / 2 + 1e-8 || a.x >= (width + reserved) / 2 - 1e-8)
              for (const b of boxes.slice(i + 1)) {
                assert.ok(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y)
              }
            }
          }
        }
      }
    }
  }
})

test('steer is symmetric and progressive, ignores dead zone and saturates at both locks', () => {
  const settings = { deadzone: 0.1 }
  assert.equal(steer(-0.1, settings), 0)
  assert.equal(steer(0.55, settings), -steer(-0.55, settings))
  assert.ok(steer(0.55, settings) < 0.5)
  for (const sensitivity of [0.5, 1, 1.8]) {
    const profile = { ...settings, sensitivity }
    assert.equal(steer(1, profile), 1)
    assert.equal(steer(-5, profile), -1)
    assert.ok(steer(0.11, profile) > 0)
  }
  assert.ok(steer(0.6, settings) < steer(0.6, { ...settings, sensitivity: 1.8 }))
})

test('short practice area still previews size and lift without clipping manual controls', () => {
  const preview = (size, lift) => padLayout(350, 210, { size, lift, manual: true, mode: 'wheel' }, true)
  const small = preview(0.8, 0)
  const large = preview(1.25, 0)
  const raised = preview(1.25, 15)
  assert.ok(small.gas.h < large.gas.h)
  assert.ok(raised.gas.y + raised.gas.h < large.gas.y + large.gas.h)
  assert.ok(raised.shiftUp.y > 0 && raised.hand.y > 0)
})

test('thumb steering anchors at touchdown, survives overshoot and allows rapid countersteer', () => {
  const { start, move, end, at } = setup()
  assert.equal(start(7, 'pad', 0.72).side, 0)
  assert.equal(move(7, ...at('pad', 0.72, -0.7)).side, 0)
  assert.equal(move(7, ...at('pad', 1.4)).side, 1)
  assert.equal(move(7, ...at('pad', 0.2)).side, -1)
  assert.equal(move(7, ...at('pad', 0.72)).side, 0)
  end(7)
  assert.equal(start(7, 'pad', 0.12).side, 0)
  assert.equal(move(7, 1, 744).side, -1)
  const mirrored = setup({ leftHanded: true })
  mirrored.start(7, 'pad', 0.86)
  assert.equal(mirrored.move(7, 389, 744).side, 1)
})

test('wheel unwraps angles at the left edge, reanchors at the hub and unwinds from lock', () => {
  const { start, move, at } = setup({ mode: 'wheel' })
  const turn = (x, y) => move(4, ...at('wheel', x, y)).side
  start(4, 'wheel', 0, 0.6)
  const small = turn(0, 0.4)
  assert.ok(small > 0 && small < 0.2)
  assert.equal(turn(0.5, 0.5), small)
  assert.equal(turn(1, 0.5), small)
  assert.equal(turn(0, 0.5), small)
  assert.equal(turn(1, 0.5), small)
  assert.equal(turn(0.3, 1), 1)
  assert.ok(turn(1, 0.5) < 0.2)
})

test('sliding arrows preserve direction with mirrored controls and independent contacts', () => {
  const { start, move, end, at } = setup({ mode: 'arrows', leftHanded: true })
  assert.equal(start(1, 'left').side, -1)
  assert.equal(move(1, ...at('right')).side, 1)
  assert.equal(start(2, 'left').side, -1)
  assert.equal(end(2).side, 1)
  assert.deepEqual(end(1), neutral)
})

test('split pedals support simultaneous left-foot braking, crossing and pressure changes', () => {
  for (const leftHanded of [false, true]) {
    const { start, move, end, at } = setup({ pedals: 'split', leftHanded })
    assert.equal(start(1, 'gas', 0.5, 0.02).gas, 1)
    const trail = start(2, 'brake', 0.5, 0.72)
    assert.ok(trail.brake > 0.2 && trail.brake < 0.3 && trail.gas === 1)
    const cross = move(1, ...at('brake'))
    assert.ok(cross.gas === 0 && Math.abs(cross.brake - 0.5) < 1e-8)
    assert.equal(end(1).brake, trail.brake)
    assert.deepEqual(move(2, ...at('brake', 0.5, 1.3)), neutral)
  }
})

test('buttons stay digital, rocker coasts through neutral and tilt separates the pedals', () => {
  const buttons = setup({ pedals: 'buttons' })
  assert.equal(buttons.start(1, 'gas', 0.5, 0.95).gas, 1)
  assert.equal(buttons.move(1, ...buttons.at('brake')).gas, 1)

  const rocker = setup({ pedals: 'rocker' })
  assert.equal(rocker.start(1, 'rocker', 0.5, 0.03).gas, 1)
  assert.deepEqual(rocker.move(1, ...rocker.at('rocker', 0.5, 0.55)), neutral)
  assert.deepEqual(rocker.move(1, ...rocker.at('rocker', 0.5, 0.98)), { ...neutral, brake: 1 })

  const tilt = setup({ mode: 'tilt', pedals: 'rocker' })
  assert.ok(tilt.at('gas')[0] - tilt.at('brake')[0] > 220)
  tilt.start(1, 'gas')
  assert.equal(tilt.move(1, ...tilt.at('brake')).brake, 0)
})

test('shift and reverse are single pulses, handbrake is momentary, clearing discards old touches', () => {
  const { start, move, end, clear, at } = setup({ manual: true })
  assert.equal(start(1, 'hand').hand, true)
  assert.equal(start(2, 'reverse').reverse, true)
  assert.deepEqual(move(2, ...at('reverse')), { ...neutral, hand: true })
  assert.equal(start(3, 'shiftUp').shift, 1)
  assert.equal(move(3, ...at('shiftDown')).shift, undefined)
  assert.deepEqual(end(1), neutral)
  assert.equal(start(4, 'shiftDown').shift, -1)
  start(5, 'gas')
  assert.deepEqual(clear(), neutral)
  assert.equal(move(5, ...at('gas')), undefined)
  assert.equal(end(5), undefined)
})

test('precision steering keeps equal 20 px strokes and still reaches both locks', () => {
  for (const [width, height] of [[320, 568], [390, 844], [568, 320], [667, 375], [844, 390]]) {
    for (const leftHanded of [true, false]) {
      const options = { precision: true, leftHanded }
      const boxes = padLayout(width, height, options)
      const input = touchInput(boxes, options, width)
      const pad = boxes.pad
      for (let x = pad.x; x < pad.x + pad.w; x += 2) {
        input.start(1, 'pad', x, pad.y + 30)
        if (x >= 25 && width - x >= 25) {
          const left = input.move(1, x - 20, pad.y).side
          const right = input.move(1, x + 20, pad.y).side
          assert.ok(Math.abs(left + right) < 0.05 && right > 0)
        }
        assert.equal(input.move(1, 1, pad.y).side, -1)
        assert.equal(input.move(1, width - 1, pad.y).side, 1)
        assert.deepEqual(input.end(1), neutral)
      }
    }
  }
})

test('precision split pedals taper to neutral, ignore seam jitter and release over the upper row', () => {
  for (const leftHanded of [false, true]) {
    const { start, at, move, end } = setup({ precision: true, pedals: 'split', leftHanded })
    for (const key of ['gas', 'brake']) {
      const [x, y] = at(key, 0.5, 0.05)
      const opposite = key === 'gas' ? 'brake' : 'gas'
      const [otherX] = at(opposite)
      const middle = (x + otherX) / 2
      const sign = Math.sign(x - middle)
      assert.equal(start(1, key, 0.5, 0.05)[key], 1)
      const taper = move(1, middle + sign * 6, y)
      assert.ok(taper[key] > 0.35 && taper[key] < 0.65)
      for (const jitter of [2, -2, 0.5, -0.5, 0]) {
        const coast = move(1, middle + jitter, y)
        assert.equal(coast.gas + coast.brake, 0)
      }
      const cross = move(1, otherX, y)
      assert.equal(cross[key], 0)
      assert.equal(cross[opposite], 1)
      for (const upper of ['hand', 'reverse']) {
        const state = move(1, ...at(upper))
        assert.ok(!state.gas && !state.brake && !state.hand && !state.reverse)
      }
      assert.deepEqual(end(1), neutral)
    }
  }
})

test('manual flick shifts once on deliberate vertical movement with continuous steering and gas', () => {
  for (const leftHanded of [true, false]) {
    const { start, move, at, end } = setup({ flickShift: true, manual: true, leftHanded })
    start(1, 'gas', 0.5, 0.05)
    for (const shift of [1, -1]) {
      start(2, 'pad')
      const [x, y] = at('pad', 0.8)
      const steer = move(2, x, y - shift * 20)
      assert.equal(steer.shift, undefined)
      const flick = move(2, x, y - shift * 55)
      assert.equal(flick.shift, shift)
      assert.equal(flick.gas, 1)
      assert.equal(flick.side, steer.side)
      assert.ok(flick.side > 0.5)
      assert.equal(move(2, x, y + shift * 60).shift, undefined)
      end(2)
    }
    assert.equal(start(3, 'shiftUp').shift, 1)
  }
  for (const options of [{ manual: true }, { flickShift: true }]) {
    const { start, move, at } = setup(options)
    start(1, 'pad')
    assert.equal(move(1, ...at('pad', 0.5, -0.7)).shift, undefined)
  }
})

test('relayout distinguishes a displaced held target from browser chrome jitter', () => {
  const old = padLayout(844, 390, {})
  const held = ['pad', 'brake']
  assert.equal(displaced(old, padLayout(844, 386, {}), held), false)
  assert.equal(displaced(old, padLayout(390, 844, {}), held), true)
  assert.equal(displaced(old, old, held, 23), true)
  assert.equal(displaced(old, null, held), true)
  assert.equal(displaced(old, null, []), false)
})
