import assert from 'node:assert/strict'
import { test } from 'node:test'
import { padLayout, steer, touchInput } from './pad-model.js'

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
