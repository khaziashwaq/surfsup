import assert from 'node:assert/strict'
import test from 'node:test'
import * as THREE from 'three'
import { FollowCamera, VIEWS } from '../src/camera/FollowCamera.ts'
import { OceanField } from '../src/ocean/OceanField.ts'
import type { Rider } from '../src/surf/Rider.ts'
import { SurfPhysics } from '../src/surf/SurfPhysics.ts'
import { TROPICAL } from '../src/world/destinations.ts'

/** Two minutes of surfing, falling, diving and wading. The nearest the camera came to him in each kind of moment, unless it was in his head. */
function nearest(view: (typeof VIEWS)[number], look: number) {
  let s = 7919
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => (s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32)
  sea.freshen(0)
  const surf = new SurfPhysics(sea, TROPICAL)
  const lens = new THREE.PerspectiveCamera(52, 16 / 9, 0.12, 1000)
  const follow = new FollowCamera()
  const still = { at: new THREE.Vector3() }
  const rider = { where: () => (still.at.set(surf.x, surf.y + 1.5, surf.z), still) } as unknown as Rider
  follow.view = view
  follow.cut(surf)
  const near: Record<string, number> = {}
  const dt = 1 / 60
  for (let i = 0; i < 60 * 120; i++) {
    const w = surf.wave
    const ashore = i > 60 * 95 // the last stretch, he paddles in and walks
    surf.step(dt, {
      spin: !surf.spinning && (surf.facing < 0) === (ashore || (!!w && w.ahead < 45 && i % 1800 > 600)) && surf.mode !== 'stand',
      pop: (surf.caught && surf.mode === 'prone' && i % 3 === 0) || (surf.facing < 0 && !!w && w.ahead < 3),
      stall: false, paddle: ashore || surf.facing < 0 || (!!w && w.ahead < 13), steer: surf.mode === 'stand' ? Math.sin(i / 40) : 0,
    })
    sea.step(dt, surf.x)
    follow.update(lens, dt, i * dt, sea, surf, rider, { x: look, y: i % 120 < 60 ? look : -look })
    if (follow.eyes.on) continue
    const kind = surf.dive > 0 ? 'dive' : surf.mode
    near[kind] = Math.min(near[kind] ?? 99, Math.hypot(lens.position.x - surf.x, lens.position.y - surf.y - 0.5, lens.position.z - surf.z))
  }
  return near
}

test('seen from outside, the surfer is always far away', () => {
  for (const view of VIEWS)
    for (const look of [0, 9]) {
      const near = nearest(view, look)
      for (const [kind, metres] of Object.entries(near)) assert.ok(metres > 6.5, `${view}, ${kind}: ${metres.toFixed(1)} m`)
      if (view === 'follow' && !look) for (const kind of ['sit', 'prone', 'stand', 'wipeout']) assert.ok(near[kind], `never saw ${kind}`)
      if (process.env.SHOW) console.log(view, look, near)
    }
})
