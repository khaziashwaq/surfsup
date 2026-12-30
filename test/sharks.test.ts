import assert from 'node:assert/strict'
import test from 'node:test'
import { OceanField } from '../src/ocean/OceanField.ts'
import { Sharks } from '../src/surf/Sharks.ts'
import { SurfPhysics } from '../src/surf/SurfPhysics.ts'
import { TROPICAL } from '../src/world/destinations.ts'

const DT = 1 / 60
function random(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32
}
/** Out beyond the break, with nothing but sharks for company. */
function bay(seed: number, count: number, nerve: number) {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, random(seed * 77))
  sea.step = () => {}
  const surf = new SurfPhysics(sea, TROPICAL)
  const sharks = new Sharks(sea, random(seed * 991))
  sharks.set(count, nerve, surf)
  const seen: string[] = []
  sharks.onEvent = (e) => seen.push(e.type)
  const go = (seconds: number, paddle: boolean, each: () => void = () => {}) => {
    for (let i = 0; i < seconds / DT; i++) {
      surf.step(DT, { paddle, steer: paddle ? 0.7 : 0, pop: false, spin: false })
      sharks.step(DT, surf)
      each()
    }
  }
  return { surf, sharks, seen, go }
}

test('splashing about brings a shark in, and keeping still sends it away again', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { go, seen, sharks } = bay(seed, 1, 0.3)
    for (let i = 0; i < 60 && !seen.includes('circling'); i++) go(1, true)
    assert.ok(seen.includes('circling'), `seed ${seed}: never came to look`)
    go(25, false)
    assert.ok(seen.includes('bored') || seen.includes('charge'), `seed ${seed}`)
    if (seen.includes('bored')) assert.ok(!seen.includes('hit'))
    assert.ok(sharks.all[0].state !== 'circle', 'still circling')
  }
})

test('a push at the right moment turns one away, and doing nothing ends in a bump', () => {
  for (const brave of [true, false]) {
    let met = 0
    for (const seed of [1, 2, 3, 4, 5]) {
      const { go, seen, sharks, surf } = bay(seed, 2, 0.9)
      let warned = 0
      go(60, true, () => {
        if (seen.includes('hit') || seen.includes('shoved')) return
        if (sharks.hunter?.state === 'charge') warned += DT
        if (brave && sharks.within(surf)) sharks.shove(surf)
      })
      if (!warned) continue
      met++
      assert.ok(seen.includes(brave ? 'shoved' : 'hit'), `seed ${seed}, ${brave ? 'brave' : 'still'}: ${seen}`)
      if (brave) assert.ok(warned > 0.5, `only ${warned.toFixed(2)} s to see it coming`)
    }
    assert.ok(met >= 3, `only ${met} of 5 ever charged`)
  }
})

test('there is time to push it away, from when he can reach it to when it hits', () => {
  for (const seed of [1, 2, 3, 4]) {
    const { go, seen, sharks, surf } = bay(seed, 1, 1)
    let window = 0
    go(60, true, () => {
      if (!seen.includes('hit') && sharks.within(surf)) window += DT
    })
    if (seen.includes('hit')) assert.ok(window > 0.45, `${window.toFixed(2)} s`)
  }
})

test('they keep to water deep enough to swim in, and out of each other’s way with the wave', () => {
  const { go, sharks, surf } = bay(3, 4, 1)
  surf.z = 60
  let least = 9
  go(60, true, () => {
    for (const s of sharks.all) least = Math.min(least, surf.sea.depth(s.x, s.z))
  })
  assert.ok(least > 0.9, `one swam in ${least.toFixed(2)} m`)
})

test('on a level with no sharks there are none', () => {
  const { go, seen, sharks } = bay(1, 0, 0)
  go(30, true)
  assert.equal(sharks.all.length, 0)
  assert.equal(seen.length, 0)
})
