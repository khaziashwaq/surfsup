import assert from 'node:assert/strict'
import test from 'node:test'
import { Sim, clamp } from '../src/sim.ts'

function random(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32
}

/** Paddles when the wave is `gap` metres away, pops up when lifted, then holds `angle`. */
function surf(seed: number, gap: number, angle: number) {
  const sim = new Sim(random(seed * 7919))
  for (let i = 0; i < 60 * 120; i++) {
    const w = sim.nearest
    const side = w && sim.x < w.peakX ? -1 : 1
    const riding = sim.mode === 'stand'
    sim.step(1 / 120, {
      paddle: sim.mode === 'prone' || (!!w && sim.z - w.z < gap),
      popUp: sim.caught,
      steer: riding ? clamp((side * angle - sim.heading) * 4, -1, 1) : 0,
    })
    if (sim.mode === 'done' || sim.mode === 'wipeout') break
  }
  return sim
}

const seeds = Array.from({ length: 20 }, (_, i) => i + 1)

test('good timing catches the wave and angling along it gives a long ride', () => {
  for (const s of seeds) assert.ok(surf(s, 14, 0.7).rideTime > 10, `seed ${s}`)
})

test('paddling far too early or too late almost always misses the wave', () => {
  // A very late drop on a small wave can just about work, as it can in real life.
  const caught = (gap: number) => seeds.filter((s) => surf(s, gap, 0.7).rideTime > 0).length
  assert.ok(caught(30) <= 2, 'early')
  assert.ok(caught(7) <= 2, 'late')
})

test('riding straight at the beach ends in a wipeout', () => {
  for (const s of seeds) assert.equal(surf(s, 14, 0).mode, 'wipeout', `seed ${s}`)
})
