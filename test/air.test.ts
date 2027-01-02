import assert from 'node:assert/strict'
import test from 'node:test'
import { clamp } from '../src/core/math.ts'
import { OceanField } from '../src/ocean/OceanField.ts'
import { Judge } from '../src/surf/Judge.ts'
import { SurfPhysics, type Air } from '../src/surf/SurfPhysics.ts'
import { TROPICAL } from '../src/world/destinations.ts'

/** Rides one wave, going up at the lip whenever he has the speed for it. */
function ride(seed: number, { jump = true, fps = 60, askew = 0.9 } = {}) {
  let a = seed
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  })
  const s = new SurfPhysics(sea, TROPICAL)
  const judge = new Judge()
  s.toLineup()
  s.heading = 0
  sea.freshen(s.x, -48)
  const airs: (Air & { hard: number })[] = []
  const falls: number[] = [] // how fast he was sinking, each moment of each flight
  let over = ''
  let up = false
  s.onEvent = (e) => {
    if (e.type === 'land') airs.push({ ...e.air, hard: e.hard })
    if (e.type === 'rideEnd' || e.type === 'wipeout') over = e.type
  }
  const sub = Math.round(120 / fps)
  const dt = 1 / fps / sub
  for (let t = 0; t < 40 && !over; t += 1 / fps) {
    const w = s.wave
    const standing = s.mode === 'stand'
    let steer = 0
    let pop = s.caught && s.mode === 'prone' && s.modeTime > 0.1
    if (standing && w) {
      const h = w.ahead / (w.size / 2)
      if (!s.aloft && !up && s.modeTime > 1.5 && h > 2.6 && s.speed > 6.5) up = true
      if (up && h < -0.3) up = false
      pop = jump && up && h < 1.6
      steer = clamp((w.side * (s.aloft ? askew : up ? 2.1 : 0.55) - s.heading) * 6, -1, 1)
    }
    for (let k = 0; k < sub; k++) {
      const [before, flying] = [s.vy, s.aloft]
      sea.step(dt, s.x)
      s.step(dt, { paddle: !standing && !!w && w.ahead < 14 && w.face > -1 && s.facing > 0.9, steer, pop: pop && k === 0, spin: false, stall: false })
      judge.watch(s, dt)
      if (flying && s.aloft) falls.push((before - s.vy) / dt)
    }
  }
  return { airs, falls, over, card: judge.close(over === 'wipeout') }
}

test('hitting the lip at speed with Space pressed throws him into the air, and only then', () => {
  for (const seed of [1, 2, 3]) {
    assert.ok(ride(seed).airs.length >= 3, `seed ${seed}`)
    assert.equal(ride(seed, { jump: false }).airs.length, 0)
  }
})

test('in the air he falls as anything falls, for as long and as high as the throw says', () => {
  const { airs, falls } = ride(2)
  for (const g of falls) assert.ok(Math.abs(g - 9.81) < 0.2, `fell at ${g}`)
  for (const { time, high } of airs) {
    assert.ok(time > 0.5 && time < 1.5, `${time} s`)
    assert.ok(high > 0.4 && high < 2.8, `${high} m`)
  }
})

test('the first jump is the same on a slow machine and a fast one', () => {
  const first = [30, 60, 120].map((fps) => ride(4, { fps }).airs[0].time)
  assert.ok(Math.max(...first) - Math.min(...first) < 0.1, first.join(' '))
})

test('a landed jump scores, and coming down sideways is a fall', () => {
  const good = ride(2)
  assert.ok(good.card.air > 0.5)
  assert.ok(good.card.moves.some((m) => m.trick === 'air' && m.points > 0.5))
  const bad = ride(2, { askew: -1.6 })
  assert.equal(bad.over, 'wipeout')
  assert.ok(bad.airs.length < good.airs.length)
})
