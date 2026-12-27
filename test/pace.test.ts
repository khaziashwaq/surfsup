import assert from 'node:assert/strict'
import test from 'node:test'
import { Pace, Sharpness } from '../src/core/pace.ts'

test('jittery frame times come out even, and no time is lost', () => {
  const pace = new Pace()
  let real = 0
  let given = 0
  let worst = 0
  for (let i = 0; i < 1200; i++) {
    const delta = 1 / 60 + Math.sin(i * 12.9898) * 0.003
    const step = pace.next(delta)
    real += delta
    given += step
    if (i > 60) worst = Math.max(worst, Math.abs(step - 1 / 60))
  }
  assert.ok(worst < 0.0008, `steps wobble by ${worst}`)
  assert.ok(Math.abs(real - given) < 0.03, `drifted ${real - given}`)
})

test('dropped frames are caught up at once', () => {
  const pace = new Pace()
  for (let i = 0; i < 60; i++) pace.next(1 / 60)
  assert.equal(pace.next(0.05), 0.05)
})

test('the picture gets sharper or softer to suit the machine, then settles', () => {
  const s = new Sharpness()
  let changes = 0
  // A machine that needs 30 ms for every pixel at full sharpness.
  for (let i = 0; i < 60 * 60; i++) if (s.frame(Math.max(1 / 60, 0.03 * s.scale ** 2)) && i > 600) changes++
  assert.ok(0.03 * s.scale ** 2 < 0.021, `scale ${s.scale}`)
  assert.ok(changes <= 3, `${changes} changes after settling`)
})
