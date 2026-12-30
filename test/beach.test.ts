import assert from 'node:assert/strict'
import test from 'node:test'
import { OceanField } from '../src/ocean/OceanField.ts'
import { SurfPhysics, type Input } from '../src/surf/SurfPhysics.ts'
import { TROPICAL } from '../src/world/destinations.ts'

const DT = 1 / 120
function ashore() {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => 0.4)
  sea.step = () => {} // no waves
  const surf = new SurfPhysics(sea, TROPICAL)
  surf.toBeach()
  const events: string[] = []
  surf.onEvent = (e) => events.push(e.type)
  const go = (seconds: number, input: Partial<Input>, until = () => false) => {
    let t = 0
    for (; t < seconds && !until(); t += DT) surf.step(DT, { paddle: false, steer: 0, pop: false, spin: false, ...input })
    return t
  }
  return { surf, events, go }
}

test('he walks, breaks into a run, and stops when told to', () => {
  const { surf, go } = ashore()
  go(0.3, { paddle: true })
  assert.ok(surf.speed > 0.8 && surf.speed < 2.2, `${surf.speed.toFixed(1)} m/s at first`)
  go(0.9, { paddle: true })
  assert.ok(surf.speed > 4.5, `${surf.speed.toFixed(1)} m/s`)
  go(0.8, {})
  assert.ok(surf.speed < 0.2, `still doing ${surf.speed.toFixed(1)} m/s`)
  assert.equal(surf.mode, 'wade')
})

test('running into the sea he throws himself onto the board, and paddles on', () => {
  const { surf, events, go } = ashore()
  const t = go(20, { paddle: true }, () => surf.mode === 'prone')
  assert.equal(surf.mode, 'prone')
  assert.ok(events.includes('leap'))
  assert.ok(t < 9, `took ${t.toFixed(1)} s`)
  assert.ok(surf.speed > 2, `${surf.speed.toFixed(1)} m/s`)
  const { z } = surf
  go(5, { paddle: true })
  assert.ok(surf.z < z - 6)
})

test('he can run about on the sand, but not into the trees or through the rocks', () => {
  for (const steer of [1, -1, 0.35]) {
    const { surf, go } = ashore()
    let most = 0
    go(25, { paddle: true, steer }, () => {
      most = Math.max(most, surf.z)
      for (const { x, z, r } of TROPICAL.rocks) assert.ok(Math.hypot(surf.x - x, surf.z - z) > r, 'he is inside a rock')
      return surf.mode !== 'wade'
    })
    assert.ok(most < TROPICAL.bounds.z[1] + 19, `got to z ${most.toFixed(0)}`)
  }
  // Straight at the biggest rock by the way in.
  const { surf, go } = ashore()
  Object.assign(surf, { x: 6.9, z: 109 })
  const t = go(12, { paddle: true }, () => {
    for (const { x, z, r } of TROPICAL.rocks) assert.ok(Math.hypot(surf.x - x, surf.z - z) > r, 'he is inside a rock')
    return surf.mode !== 'wade'
  })
  assert.ok(t < 12, 'he got stuck behind it')
})
