import assert from 'node:assert/strict'
import test from 'node:test'
import { OceanField } from '../src/ocean/OceanField.ts'
import { SurfPhysics } from '../src/surf/SurfPhysics.ts'
import { Tumble, within } from '../src/surf/Tumble.ts'
import { BODY, conj, mul, toVector, turn } from '../src/surf/body.ts'
import { TROPICAL } from '../src/world/destinations.ts'

test('a wipeout throws rider and board, keeps them leashed, and brings both back up', async () => {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => 0.4)
  const surf = new SurfPhysics(sea, TROPICAL)
  const loose = await Tumble.load(sea)
  surf.loose = loose
  sea.freshen(0)
  let deepest = 0
  let turned = 0
  let apart = 0 // how far any joint comes out of its socket
  let forced = 0 // how far any joint is bent past what it can do
  let fastest = 0
  const bent: Record<string, number[]> = {}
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
    for (const p of loose.parts) {
      const v = p.body.linvel()
      fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z))
      if (!p.up) continue
      const a = p.up.body.translation()
      const b = p.body.translation()
      const from = BODY.find((x) => x.bone === p.up!.bone)!.joint
      const r = turn({ x: p.joint.x - from.x, y: p.joint.y - from.y, z: p.joint.z - from.z }, p.up.body.rotation())
      apart = Math.max(apart, Math.hypot(a.x + r.x - b.x, a.y + r.y - b.y, a.z + r.z - b.z))
      const now = toVector(mul(conj(p.up.body.rotation()), p.body.rotation()))
      const can = within(BODY.find((x) => x.bone === p.bone)!, now)
      if (can) forced = Math.max(forced, Math.hypot(can.x - now.x, can.y - now.y, can.z - now.z))
      ;(bent[p.bone] ??= []).push(Math.hypot(now.x, now.y, now.z))
    }
    deepest = Math.max(deepest, sea.height(rider.at.x, rider.at.z) - rider.at.y)
    turned = Math.max(turned, 1 - Math.abs(rider.rot.w))
    const gap = Math.hypot(rider.at.x - board.at.x, rider.at.y - board.at.y, rider.at.z - board.at.z)
    assert.ok(gap < 5, `leash stretched to ${gap}`)
  }
  assert.ok(deepest > 0.5, `went ${deepest} m under`)
  assert.ok(turned > 0.2, 'he was rolled over')
  assert.ok(apart < 0.01, `a joint came ${apart} m apart`)
  assert.ok(forced < 0.15, `a joint was forced ${forced} rad too far`)
  assert.ok(fastest < 20, `something flew off at ${fastest} m/s`)
  const range = (b: string) => Math.max(...bent[b]) - Math.min(...bent[b])
  for (const b of ['LeftArm', 'RightArm', 'LeftUpLeg', 'RightLeg', 'Spine', 'Head']) assert.ok(range(b) > 0.25, `${b} hardly moved: ${range(b)}`)
  assert.ok(surf.z - from > 1, `carried ${surf.z - from} m towards the beach`)
  assert.ok(sea.height(loose.rider.at.x, loose.rider.at.z) - loose.rider.at.y < 0.8, 'he came up')
  if (process.env.SHOW) console.log({ apart, forced, fastest, deepest, turned, carried: surf.z - from })
})
