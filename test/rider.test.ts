import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as THREE from 'three'
import type { Input } from '../src/surf/SurfPhysics.ts'
import { Moves } from '../src/character/Moves.ts'
import { Rig } from '../src/character/rig.ts'
import { OceanField } from '../src/ocean/OceanField.ts'
import { Rider, within } from '../src/surf/Rider.ts'
import { SurfPhysics, type Mode } from '../src/surf/SurfPhysics.ts'
import { bodyFor, conj, mul, toVector, turn } from '../src/surf/body.ts'
import { into } from '../src/surf/hull.ts'
import { TROPICAL } from '../src/world/destinations.ts'

const DT = 1 / 120
const NOTHING: Input = { paddle: false, steer: 0, pop: false, spin: false }
const size = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z)

/** The skeleton out of a surfer's file, without his skin. */
function skeleton(who: number) {
  const file = readFileSync(new URL(`../public/surfers/${who}/surfer.glb`, import.meta.url))
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as { nodes: { name?: string; translation?: number[]; children?: number[] }[] }
  const bones = json.nodes.map((n) => {
    const o = /^(Hips|Spine|Neck|Head|Left|Right)/.test(n.name ?? '') ? new THREE.Bone() : new THREE.Object3D()
    o.name = n.name ?? ''
    if (n.translation) o.position.fromArray(n.translation)
    return o
  })
  json.nodes.forEach((n, i) => n.children?.forEach((c) => bones[i].add(bones[c])))
  const root = new THREE.Group()
  for (const b of bones) if (!b.parent) root.add(b)
  return root
}

/** The whole of him, as the game puts him together, and everything worth watching while he moves. */
function man(who = 1, luck = 0.4) {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => luck)
  const surf = new SurfPhysics(sea, TROPICAL)
  const rig = new Rig(skeleton(who))
  const rider = (surf.loose = new Rider(sea, bodyFor((b) => rig.restPosition(b))))
  const ankle = rig.restPosition('LeftFoot').y
  const moves = new Moves(rig, { ankle: ankle - 0.078, leg: rig.restPosition('LeftUpLeg').y - ankle - 0.936, chest: 0 })
  const eye = new THREE.Vector3(3, 2, 4)
  const seen = { modes: new Set<Mode>(), apart: 0, forced: 0, spin: 0, jump: 0, sunk: 0, slid: 0, time: 0 }
  let last = new Map<string, { x: number; y: number; z: number }>()
  sea.freshen(surf.x)
  const step = (input: Input) => {
    for (let i = 0; i < 2; i++) {
      sea.step(DT, surf.x)
      surf.step(DT, i ? { ...input, pop: false, spin: false } : input)
      const here = new Map<string, { x: number; y: number; z: number }>()
      if (rider.fresh) {
        last = here
        continue
      }
      for (const p of rider.parts) {
        const { at, rot, w } = p.link
        assert.ok(Number.isFinite(at.x + at.y + at.z + rot.w), `${p.part.bone} is nowhere, ${surf.mode} ${surf.modeTime}`)
        here.set(p.part.bone, { ...at })
        seen.spin = Math.max(seen.spin, size(w))
        if (!p.up) continue
        const from = p.link.arm
        const r = turn(from, p.up.link.rot)
        seen.apart = Math.max(seen.apart, Math.hypot(p.up.link.at.x + r.x - at.x, p.up.link.at.y + r.y - at.y, p.up.link.at.z + r.z - at.z))
        const now = toVector(mul(conj(p.up.link.rot), rot))
        const can = within(p.part, now)
        if (can) seen.forced = Math.max(seen.forced, Math.hypot(can.x - now.x, can.y - now.y, can.z - now.z))
      }
      // Nothing may be somewhere else all of a sudden: that is what gives away a drawing.
      for (const [b, p] of here) {
        const q = last.get(b)
        if (q) seen.jump = Math.max(seen.jump, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) / DT)
      }
      last = here
    }
    seen.time += 2 * DT
    seen.modes.add(surf.mode)
    moves.update(2 * DT, surf, rider, seen.time, eye)
    if (rider.loose || surf.mode === 'wade') return
    const { deck } = rider
    const back = conj(deck.rot)
    for (const b of ['Hips', 'Spine2', 'Head']) {
      const p = rider.parts.find((x) => x.part.bone === b)!
      const c = p.link.c
      const l = turn({ x: p.link.at.x + c.x - deck.at.x, y: p.link.at.y + c.y - deck.at.y, z: p.link.at.z + c.z - deck.at.z }, back)
      if (surf.mode !== 'climb') seen.sunk = Math.max(seen.sunk, into(l, p.part.radius * 0.85, { x: 0, y: 0, z: 0 }))
    }
  }
  return { sea, surf, rider, moves, rig, seen, step }
}
type Man = ReturnType<typeof man>
const clamp1 = (x: number) => Math.max(-1, Math.min(1, x))
/** Catches a wave, then steers for a heading. */
const rides = ({ surf: s }: Man, heading: (side: number) => number): Input => {
  const w = s.wave
  if (s.mode === 'stand') return { ...NOTHING, steer: clamp1((heading(w ? w.side : 1) - s.heading) * 4) }
  return { ...NOTHING, spin: s.facing < 0 && !s.spinning, paddle: !!w && w.ahead < 14 && s.facing > 0.9, pop: s.caught && s.mode === 'prone' }
}
const sound = ({ seen }: Man) => {
  assert.ok(seen.apart < 1e-6, `a joint came ${seen.apart} m apart`)
  assert.ok(seen.forced < 0.45, `a joint was forced ${seen.forced} rad too far`)
  assert.ok(seen.spin < 45, `a limb spun at ${seen.spin} rad/s`)
  assert.ok(seen.jump < 22, `a part moved at ${seen.jump} m/s`)
  assert.ok(seen.sunk < 0.05, `sank ${seen.sunk} m into the board`)
  if (process.env.SHOW) console.log(seen)
}

for (const who of [1, 4, 6]) {
  test(`surfer ${who} pops up, carves, and stays on his feet`, () => {
    const m = man(who)
    const lean = { left: 0, right: 0 }
    let low = 9
    let high = 0
    for (let i = 0; i < 60 * 40 && m.surf.mode !== 'done'; i++) {
      m.step(rides(m, (side) => side * (0.85 + 0.55 * Math.sign(Math.sin(m.surf.modeTime * 2.2)))))
      if (m.surf.mode !== 'stand' || m.surf.modeTime < 1.9) continue
      const { deck } = m.rider
      const foot = (b: 'LeftFoot' | 'RightFoot') => {
        const l = m.rider.where(b).at
        const w = turn(m.rig.position(b), deck.rot)
        return Math.hypot(l.x - deck.at.x - w.x, l.y - deck.at.y - w.y, l.z - deck.at.z - w.z)
      }
      m.seen.slid = Math.max(m.seen.slid, foot('LeftFoot'), foot('RightFoot'))
      // Into the turn, whichever way it goes, and lower when it is hard.
      const h = m.rider.where('Head').at
      const inward = (h.x - deck.at.x) * Math.cos(m.surf.heading) - (h.z - deck.at.z) * Math.sin(m.surf.heading)
      if (m.surf.turn > 0.8) lean.left = Math.max(lean.left, inward)
      if (m.surf.turn < -0.8) lean.right = Math.max(lean.right, -inward)
      const crouch = size({ x: m.rider.hips.at.x - deck.at.x, y: m.rider.hips.at.y - deck.at.y, z: m.rider.hips.at.z - deck.at.z })
      low = Math.min(low, crouch)
      high = Math.max(high, crouch)
    }
    assert.ok(m.seen.modes.has('stand'), 'never stood up')
    assert.ok(m.seen.slid < 0.07, `his feet slid ${m.seen.slid} m`)
    assert.ok(lean.left > 0.25 && lean.right > 0.25, `leaned ${lean.left} left and ${lean.right} right`)
    assert.ok(high - low > 0.12, `rose and sank only ${high - low} m`)
    sound(m)
  })
}

test('jumping off the lip, his feet stay on the board, and he neither flies nor lands bent double', () => {
  const m = man(1, 0.3)
  const { surf: s, rider } = m
  let up = false
  let flown = 0
  let off = 0
  let bent = 0
  let since = 9
  for (let i = 0; i < 60 * 60 && s.mode !== 'wipeout' && flown < 4; i++) {
    const w = s.wave
    const high = w ? w.ahead / (w.size / 2) : 0
    if (s.mode === 'stand' && !s.aloft && !up && s.modeTime > 1.5 && high > 2.6 && s.speed > 6.5) up = true
    if (up && high < -0.3) up = false
    const input = rides(m, (side) => side * (s.aloft ? 0.9 : up ? 2.1 : 0.55))
    m.step(up && high < 1.6 && !s.aloft ? { ...input, pop: true } : input)
    since = s.aloft ? 0 : since + 1 / 60
    if (s.mode === 'stand' && since < 0.8) {
      const [hips, head] = [rider.where('Hips').at, rider.where('Head').at]
      // Climbing the face the board points at the sky and he stays upright: bent is away from the board's up and from the world's.
      const back = { x: head.x - hips.x, y: head.y - hips.y, z: head.z - hips.z }
      const tip = (v: typeof back) => Math.atan2(Math.hypot(v.x, v.z), v.y)
      bent = Math.max(bent, Math.min(tip(back), tip(turn(back, conj(rider.deck.rot)))))
    }
    if (!s.aloft) continue
    flown += 1 / 60
    for (const b of ['LeftFoot', 'RightFoot'] as const) {
      const { at } = rider.where(b)
      const want = turn(m.rig.position(b), rider.deck.rot)
      off = Math.max(off, Math.hypot(at.x - rider.deck.at.x - want.x, at.y - rider.deck.at.y - want.y, at.z - rider.deck.at.z - want.z))
    }
  }
  assert.ok(flown > 3, `in the air for only ${flown.toFixed(1)} s`)
  assert.ok(bent < 1.15, `his body tipped ${bent.toFixed(2)} rad over`)
  assert.ok(off < 0.08, `a foot came ${off.toFixed(2)} m away from the board`)
  sound(m)
})

test('a fall keeps his momentum, takes him under, and brings him back to his board', () => {
  const m = man()
  for (let i = 0; i < 60 * 60 && m.surf.mode !== 'wipeout'; i++) m.step(rides(m, () => 0))
  assert.equal(m.surf.mode, 'wipeout')
  const { bones } = m.rider
  const speed = () => {
    let x = 0
    let z = 0
    for (const l of bones.links) {
      x += (l.mass * (l.v.x + l.w.y * l.c.z - l.w.z * l.c.y)) / bones.mass
      z += (l.mass * (l.v.z + l.w.x * l.c.y - l.w.y * l.c.x)) / bones.mass
    }
    return Math.hypot(x, z)
  }
  const before = speed()
  assert.ok(before > 3, 'he was moving')
  let deepest = 0
  let turned = 0
  let gap = 0
  for (let i = 0; i < 60 * 8 && m.surf.mode === 'wipeout'; i++) {
    m.step(NOTHING)
    if (i === 6) assert.ok(Math.abs(speed() - before) < 2, `from ${before} to ${speed()} m/s in a tenth of a second`)
    const { hips, board } = m.rider
    deepest = Math.max(deepest, m.sea.height(hips.at.x, hips.at.z) - hips.at.y)
    turned = Math.max(turned, 1 - turn({ x: 0, y: 1, z: 0 }, hips.rot).y)
    gap = Math.max(gap, Math.hypot(hips.at.x - board.at.x, hips.at.y - board.at.y, hips.at.z - board.at.z))
  }
  assert.ok(deepest > 0.5, `went ${deepest} m under`)
  assert.ok(turned > 0.6, 'he was rolled over')
  assert.ok(gap < 5, `leash stretched to ${gap}`)
  const reach = size({ x: m.rider.hips.at.x - m.rider.board.at.x, y: 0, z: m.rider.hips.at.z - m.rider.board.at.z })
  assert.ok(reach < 2, `${reach} m from his board when he takes hold of it`)
  for (let i = 0; i < 60 * 5; i++) m.step(NOTHING)
  if (process.env.SHOW) console.log({ before, deepest, turned, gap, reach })
  sound(m)
})

test('sitting still, he stays still', () => {
  const m = man()
  for (let i = 0; i < 60 * 3; i++) m.step(NOTHING)
  // Everything moves with the swell; what must not happen is a tremble, which is a change of speed from step to step.
  let shake = 0
  let last: { x: number; y: number; z: number } | undefined
  for (let i = 0; i < 60 * 5; i++) {
    m.step(NOTHING)
    const v = { ...m.rider.where('Head').v }
    if (last) shake = Math.max(shake, Math.hypot(v.x - last.x, v.y - last.y, v.z - last.z))
    last = v
  }
  assert.ok(shake < 0.05, `his head shakes by ${shake} m/s`)
  sound(m)
})


test('popping up, both feet land together while his hands are only just leaving, in about the time real surfers take', () => {
  const { moves, rider, step, surf } = man(1)
  let landed: number[] = []
  let hands = 0
  for (let i = 0; i < 60 * 60 && !(surf.mode === 'stand' && surf.modeTime > 2); i++) {
    const w = surf.wave
    step({ paddle: surf.mode === 'prone' || (!!w && w.ahead < 11), pop: surf.caught && surf.mode === 'prone', steer: 0, spin: i === 1 })
    if (surf.mode !== 'stand') continue
    const { deck } = rider
    const height = (b: 'LeftFoot' | 'RightFoot' | 'LeftHand') => turn({ x: rider.where(b).at.x - deck.at.x, y: rider.where(b).at.y - deck.at.y, z: rider.where(b).at.z - deck.at.z }, conj(deck.rot))
    if (surf.modeTime < 0.6 && height('LeftHand').y < 0.3) hands = surf.modeTime
    for (const [k, b] of (['LeftFoot', 'RightFoot'] as const).entries()) {
      const at = height(b)
      if (landed[k] === undefined && at.y < 0.26 && Math.abs(at.z - (k ? -0.4 : 0.33)) < 0.1) landed[k] = surf.modeTime
    }
  }
  assert.equal(surf.mode, 'stand')
  assert.ok(hands > 0.3, `his hands left the board after ${hands.toFixed(2)} s`)
  const [l, r] = landed
  assert.ok(Math.abs(l - r) < 0.25, `left foot at ${l?.toFixed(2)} s, right at ${r?.toFixed(2)} s`)
  assert.ok(Math.max(l, r) > 0.6 && Math.max(l, r) < 1.3, `down after ${Math.max(l, r).toFixed(2)} s`)
  assert.ok(moves.up > 1)
})
