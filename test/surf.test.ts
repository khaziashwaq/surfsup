import assert from 'node:assert/strict'
import test from 'node:test'
import { clamp } from '../src/core/math.ts'
import { OceanField } from '../src/ocean/OceanField.ts'
import { SurfPhysics, type SurfEvent } from '../src/surf/SurfPhysics.ts'
import { TROPICAL } from '../src/world/destinations.ts'

function random(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32
}

const DT = 1 / 120
function setup(seed: number) {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, random(seed * 7919))
  sea.time = seed * 17
  sea.freshen(0)
  const surf = new SurfPhysics(sea, TROPICAL)
  const events: SurfEvent[] = []
  surf.onEvent = (e) => events.push(e)
  return { sea, surf, events }
}

/** Spins to the beach, paddles when the wave is `gap` metres away, pops up when lifted, then holds `angle`. */
function ride(seed: number, gap: number, angle: number) {
  const { sea, surf, events } = setup(seed)
  for (let i = 0; i < 60 * 120; i++) {
    const w = surf.wave
    const riding = surf.mode === 'stand'
    sea.step(DT, surf.x)
    surf.step(DT, {
      spin: i === 1,
      paddle: surf.mode === 'prone' || (!!w && i > 100 && w.ahead < gap),
      pop: surf.caught && !riding,
      steer: riding ? clamp(((w?.side ?? 1) * angle - surf.heading) * 4, -1, 1) : 0,
    })
    const last = events.at(-1)?.type
    if (last && last !== 'stand') break
  }
  return { surf, events, end: events.at(-1)! }
}

const seeds = Array.from({ length: 20 }, (_, i) => i + 1)
test('good timing catches the wave and angling along it gives a long ride', () => {
  for (const s of seeds) assert.ok(ride(s, 14, 0.7).surf.ride.time > 10, `seed ${s}`)
})

test('paddling far too early or too late almost always misses the wave', () => {
  // A very late drop on a small wave can just about work, as it can in real life.
  const caught = (gap: number) => seeds.filter((s) => ride(s, gap, 0.7).surf.ride.time > 0).length
  assert.ok(caught(40) <= 2, 'early')
  assert.ok(caught(3) <= 2, 'late')
})

test('riding straight at the beach ends in a wipeout', () => {
  for (const s of seeds) assert.equal(ride(s, 14, 0).end.type, 'wipeout', `seed ${s}`)
})

test('he can paddle anywhere, against the waves, and spin back to face the beach', () => {
  const { sea, surf } = setup(3)
  surf.z = 40
  const go = (seconds: number, input: Partial<Parameters<typeof surf.step>[1]>) => {
    for (let i = 0; i < seconds * 120; i++) {
      sea.step(DT, surf.x)
      const w = surf.wave
      surf.step(DT, { paddle: false, steer: 0, spin: false, pop: !!w && w.ahead > 1 && w.ahead < 4 && surf.facing < 0, ...input })
    }
  }
  go(60, { paddle: true })
  assert.ok(surf.z < 5, `reached z ${surf.z}`)
  const { z } = surf
  go(1 / 120, { spin: true })
  go(1, {})
  assert.ok(surf.facing > 0.99)
  go(5, { paddle: true })
  assert.ok(surf.z > z + 3)
})

test('white water drags him back, and a duck dive gets him under it', () => {
  const pushed = (dive: boolean) => {
    const { sea, surf } = setup(5)
    surf.z = 72
    surf.x = sea.breakers[0].peakX
    // Until three seconds after the first broken wave has gone by.
    for (let i = 0, met = 0; i < 60 * 120 && met < 3 * 120; i++) {
      sea.step(DT, surf.x)
      const w = surf.wave
      if (met || (w && w.ahead < 1)) met++
      surf.step(DT, { paddle: true, steer: 0, spin: false, pop: dive && !!w && w.ahead > 0 && w.ahead < 5 })
    }
    return surf.z
  }
  const over = pushed(false)
  const under = pushed(true)
  assert.ok(under < over - 5, `over ${over}, under ${under}`)
})

test('slowing down to let the wave catch up gets him into the barrel', () => {
  let barrelled = 0
  for (const seed of seeds.slice(0, 10)) {
    const { sea, surf, events } = setup(seed)
    for (let i = 0; i < 60 * 120; i++) {
      const w = surf.wave
      const riding = surf.mode === 'stand'
      sea.step(DT, surf.x)
      const line = (w?.side ?? 1) * clamp(0.95 + ((w?.ahead ?? 0) - 1.4) * 0.35, 0.3, 1.45)
      surf.step(DT, {
        spin: i === 1,
        paddle: riding ? w!.face < -1.8 : surf.mode === 'prone' || (!!w && i > 100 && w.ahead < 13),
        stall: riding && w!.face > -0.6 && surf.speed > 5 && w!.ahead > 0.9,
        pop: surf.caught && !riding,
        steer: riding ? clamp((line - surf.heading) * 4, -1, 1) : 0,
      })
      if (events.length && events.at(-1)!.type !== 'stand') break
    }
    if (surf.ride.barrel > 1.5) barrelled++
  }
  assert.ok(barrelled >= 6, `${barrelled} of 10`)
})

test('from anywhere along the shore he can wade out, hop on and get back to the line-up', () => {
  for (const [seed, x, heading] of [[1, 0, Math.PI], [4, -60, 0], [9, 90, 0.4], [12, -150, Math.PI]]) {
    const { sea, surf } = setup(seed)
    Object.assign(surf, { x, z: 101, heading })
    let t = 0
    const seen = new Set<string>()
    for (; t < 100 && surf.z > 8; t += DT) {
      const w = surf.wave
      sea.step(DT, surf.x)
      surf.step(DT, { paddle: surf.facing < 0, steer: 0, spin: surf.facing > 0 && !surf.spinning, pop: !!w && w.ahead > 0 && w.ahead < 5 && w.face < 2 })
      seen.add(surf.mode)
    }
    assert.ok(surf.z <= 8, `seed ${seed}: stuck at z ${surf.z.toFixed(0)} after ${t.toFixed(0)} s`)
    assert.ok(!seen.has('wipeout'))
  }
})
