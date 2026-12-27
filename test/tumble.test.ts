import assert from 'node:assert/strict'
import test from 'node:test'
import { OceanField } from '../src/ocean/OceanField.ts'
import { SurfPhysics } from '../src/surf/SurfPhysics.ts'
import { Tumble } from '../src/surf/Tumble.ts'
import { TROPICAL } from '../src/world/destinations.ts'

test('a wipeout throws rider and board, keeps them leashed, and brings both back up', async () => {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => 0.4)
  const surf = new SurfPhysics(sea, TROPICAL)
  const loose = await Tumble.load(sea)
  surf.loose = loose
  sea.freshen(0)
  let deepest = 0
  let turned = 0
  // Just sit there until a wave breaks on him.
  surf.z = 30
  surf.x = sea.breakers[0].peakX
  for (let i = 0; i < 60 * 120 && surf.mode !== 'wipeout'; i++) {
    sea.step(1 / 120, surf.x)
    surf.step(1 / 120, { paddle: false, steer: 0, pop: false, spin: false })
  }
  assert.equal(surf.mode, 'wipeout')
  const from = surf.z
  while (surf.mode === 'wipeout') {
    sea.step(1 / 120, surf.x)
    surf.step(1 / 120, { paddle: false, steer: 0, pop: false, spin: false })
    const { rider, board } = loose
    for (const v of [...Object.values(rider.at), ...Object.values(board.at)]) assert.ok(Number.isFinite(v))
    deepest = Math.max(deepest, sea.height(rider.at.x, rider.at.z) - rider.at.y)
    turned = Math.max(turned, 1 - Math.abs(rider.rot.w))
    const gap = Math.hypot(rider.at.x - board.at.x, rider.at.y - board.at.y, rider.at.z - board.at.z)
    assert.ok(gap < 5, `leash stretched to ${gap}`)
  }
  assert.ok(deepest > 0.5, `went ${deepest} m under`)
  assert.ok(turned > 0.2, 'he was rolled over')
  assert.ok(surf.z - from > 1, `carried ${surf.z - from} m towards the beach`)
  assert.ok(sea.height(loose.rider.at.x, loose.rider.at.z) - loose.rider.at.y < 0.8, 'he came up')
  if (process.env.SHOW) console.log({ deepest, turned, carried: surf.z - from })
})
