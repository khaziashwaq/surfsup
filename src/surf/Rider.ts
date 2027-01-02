import { G, clamp, damp, hypot, lerp, smoothstep, type Vec3 } from '../core/math.ts'
import type { OceanSampler } from '../ocean/types.ts'
import { Bones, type Bone, type Link } from './Bones.ts'
import { BODY, BRACE, COVER, ELBOW, REACH, SITBACK, conj, fromVector, mul, swim, toVector, tread, turn, type Part, type Quat } from './body.ts'
import { into } from './hull.ts'
import type { LooseBodies, SurfPhysics } from './SurfPhysics.ts'

const LEASH = 2.4
const WATER = 1000 // kg per cubic metre
const FLESH = 1035 // a little heavier than water; it is the air in his chest that floats him
const LUNGS = 0.005 // cubic metres
const WAX = 1.05 // how well bare feet grip a waxed deck, as a share of the weight on them
const LEGS = 2700 // newtons: what two strong legs can push with

/** Something hitting the water, for whoever makes the splash. */
export type Splash = { x: number; y: number; z: number; speed: number; size: number }

export type End = 'LeftHand' | 'RightHand' | 'LeftFoot' | 'RightFoot'
export const ENDS: End[] = ['LeftHand', 'RightHand', 'LeftFoot', 'RightFoot']
/**
 * What he is trying to do: how he means to hold himself, in the space of whatever carries him (the board, or the sand when he
 * walks). It is only an intention. Where he ends up depends on how strong he is and what is pushing him about.
 */
export type Aim = {
  hips: Vec3
  chest: Vec3
  turns: Record<string, Quat> // which way each part should face
  ends: Record<End, Vec3> // wrists and ankles
  planted: Record<End, number> // 1 where a hand or foot is holding on
  lying: number // 1 when the board carries his chest as well
  effort: number // 0..1, how hard he pulls himself into place
  brace?: number // 0..1, everything tight for an impact
}
/** What carries him: where it is, and how it moves. */
type Carrier = { at: Vec3; rot: Quat; v: Vec3; w: Vec3 }

/** A point the water pushes on: its size, its share of the body, and what the sea was last doing there. */
type Float = { point: Vec3; radius: number; volume: number; area: number; top: number; sand: number; x: number; y: number; z: number; churn: number }
const float = (point: Vec3, radius: number, volume: number, area: number): Float => ({ point, radius, volume, area, top: -99, sand: -99, x: 0, y: 0, z: 0, churn: 0 })

type Piece = { part: Part; link: Link; up: Piece | undefined; floats: Float[]; wet: number; mid: Vec3; heft: number; quick: number; under: number; low: Vec3 }

const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z })
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k })
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
const long = (a: Vec3) => hypot(a.x, a.y, a.z)
const unit = (a: Vec3): Vec3 => { const n = long(a) || 1; return { x: a.x / n, y: a.y / n, z: a.z / n } }
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x })
const blend = (a: Quat, b: Quat, t: number): Quat => {
  const s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -t : t
  const q = { x: a.x * (1 - t) + b.x * s, y: a.y * (1 - t) + b.y * s, z: a.z * (1 - t) + b.z * s, w: a.w * (1 - t) + b.w * s }
  const n = 1 / hypot(q.x, q.y, q.z, q.w)
  return { x: q.x * n, y: q.y * n, z: q.z * n, w: q.w * n }
}
/** Shortens a vector to this length if it is longer. */
const atMost = (a: Vec3, n: number): Vec3 => { const k = Math.min(1, n / Math.max(long(a), 1e-9)); return { x: a.x * k, y: a.y * k, z: a.z * k } }
const triple = (a: Vec3): [number, number, number] => [a.x, a.y, a.z]
const UP = vec(0, 1, 0)
const STILL: Quat = { x: 0, y: 0, z: 0, w: 1 }

/** How quickly each joint answers, in radians a second. Big slow muscles in the middle, light quick ones at the ends. */
const QUICK: Record<string, number> = { Spine: 17, Spine2: 17, Head: 17, Arm: 14, ForeArm: 17, Hand: 22, UpLeg: 16, Leg: 18, Foot: 24 }

/**
 * The surfer's body, from the first paddle to the last wipeout. Sixteen bones with real weights, moved only by forces: gravity,
 * the water, the board under him, and muscles that can pull just so hard. Whoever draws him says what he means to do; what he
 * actually does is worked out here.
 */
export class Rider implements LooseBodies {
  readonly bones: Bones
  /** What hit the water since this was last emptied. */
  readonly splashes: Splash[] = []
  /** The board while he is on it; the ground he walks on when he is not. */
  readonly deck: Carrier = { at: vec(), rot: STILL, v: vec(), w: vec() }
  /** Which way his weight is thrown, in the deck's space: straight up when nothing is happening. */
  readonly weight: Vec3 = vec(0, 1, 0)
  /** How many times his weight he is carrying, smoothed. */
  load = 1
  /** Thrown off: nothing holds him but the water. */
  loose = false
  /** Moved somewhere else at a stroke. Whoever steers him should say how he starts, with `place`. */
  fresh = true

  private sea: OceanSampler
  private pieces: Piece[]
  private byBone: Record<string, Piece>
  private pairs: [Piece, Piece, number][] = []
  private plank = new Bones([{ up: -1, joint: vec(), centre: vec(0, 0.04, 0), mass: 6, along: vec(0, 0, 1), round: 0.16, across: 2.9 }])
  private hull = [-1, -0.35, 0.35, 1].flatMap((z) => [-0.2, 0.2].map((x) => float(vec(x, 0.03, z), 0.06, 0.075 / 8, 0.075)))
  private was: Aim | undefined
  private aim: Aim | undefined
  private span = 1 / 60
  private since = 0
  private pull: Vec3 = vec() // how the board is speeding up, smoothed: what he feels through his feet
  private tilt: Vec3 = vec(0, 1, 0)
  private tiltV: Vec3 = vec()
  private bank = 0
  private pitch = 0
  private heave = 0
  private heaveV = 0
  private lastY = 0
  private lastRise = 0
  private dip = 0
  private lastDive = 0
  private mode = 'sit'
  private clock = 0
  private time = 0 // seconds since he fell
  private soaked = 0 // seconds since his head went under
  private slip = 0 // how much of a hold his feet still have, just after losing it
  private odd = 0
  private water: Vec3 = vec()

  constructor(sea: OceanSampler, body: Part[] = BODY) {
    this.sea = sea
    const index = new Map(body.map((p, i) => [p.bone, i]))
    this.bones = new Bones(body.map((p): Bone => {
      const d = sub(p.to, p.from)
      const l = long(d) + 1.3 * p.radius
      return {
        up: p.parent ? index.get(p.parent)! : -1, joint: p.joint, centre: add(p.from, d, 0.5), mass: p.mass, along: unit(d),
        round: 0.5 * p.mass * p.radius ** 2 + 0.002, across: p.mass * (p.radius ** 2 / 4 + l * l / 12) + 0.002,
      }
    }))
    const made: Piece[] = (this.pieces = [])
    this.byBone = {}
    body.forEach((p, i) => {
      const a = sub(p.from, p.joint)
      const b = sub(p.to, p.joint)
      const reach = long(sub(b, a)) + 2 * p.radius
      const room = (p.mass / FLESH + (p.bone === 'Spine2' ? LUNGS : 0)) / 2
      // How heavy the joint is to turn, with all that hangs from it.
      let heft = 0
      const below = (j: number): boolean => j === i || (body[j].parent ? below(index.get(body[j].parent!)!) : false)
      body.forEach((q, j) => {
        if (!below(j)) return
        const c = sub(add(q.from, sub(q.to, q.from), 0.5), p.joint)
        heft += q.mass * dot(c, c) + this.bones.links[j].across
      })
      const name = p.bone.replace(/Left|Right/, '')
      const piece: Piece = {
        part: p, link: this.bones.links[i], up: p.parent ? made[index.get(p.parent)!] : undefined, wet: 0, mid: add(a, sub(b, a), 0.5),
        floats: [a, b].map((e) => float(e, p.radius, room, p.radius * reach)), heft, quick: QUICK[name] ?? 0, under: 0, low: vec(),
      }
      made.push(piece)
      this.byBone[p.bone] = piece
    })
    // Which parts can knock into each other: not neighbours, which overlap at the joint.
    made.forEach((a, i) => made.slice(i + 1).forEach((b) => {
      const close = b.up === a || b.up?.up === a || (b.up === a.up) || (a.part.bone.startsWith('Spine') && b.up?.part.bone === 'Spine2')
      if (!close) this.pairs.push([a, b, a.part.radius + b.part.radius])
    }))
  }

  get hips() {
    return this.where('Hips')
  }
  /** Where the board is: under him, or wherever the water has taken it. */
  get board(): { at: Vec3; rot: Quat } {
    return this.loose ? this.plank.links[0] : this.deck
  }
  /** How firmly each hand and foot has hold of something. */
  get holding() {
    const p = this.loose ? undefined : this.aim?.planted
    return { Left: p?.LeftHand ?? 0, Right: p?.RightHand ?? 0, LeftFoot: p?.LeftFoot ?? 0, RightFoot: p?.RightFoot ?? 0 }
  }
  where(bone: string): { at: Vec3; rot: Quat } {
    return this.byBone[bone].link
  }
  /** Every part of him, for drawing and for checking. */
  get parts(): readonly { part: Part; link: Link; up: { link: Link } | undefined; wet: number }[] {
    return this.pieces
  }

  // ---- what he means to do ----

  /** Says how he means to be holding himself `dt` from now. */
  mean(aim: Aim, dt: number) {
    this.was = this.aim ?? aim
    this.aim = aim
    this.span = Math.max(dt, 1 / 240)
    this.since = 0
  }

  /** Puts him exactly there, moving with whatever carries him. */
  place(aim: Aim) {
    const { deck } = this
    this.was = this.aim = aim
    this.since = 0
    this.loose = this.fresh = false
    this.slip = 0
    for (const { part, link } of this.pieces) {
      link.rot = mul(deck.rot, aim.turns[part.bone] ?? STILL)
      Object.assign(link.w, vec())
    }
    const root = this.bones.links[0]
    Object.assign(root.at, add(deck.at, turn(aim.hips, deck.rot)))
    Object.assign(root.v, deck.v)
    this.bones.settle()
  }

  /** How far his body is behind what he means to do: 0 there, 1 a long way off. */
  get behind() {
    if (!this.aim || this.loose) return 0
    const { deck, aim } = this
    const off = (b: string) => long(toVector(mul(mul(deck.rot, aim.turns[b]), conj(this.byBone[b].link.rot))))
    const at = add(deck.at, turn(aim.hips, deck.rot))
    return Math.max(long(sub(at, this.bones.links[0].at)) / 0.3, off('Hips') / 0.9, off('Spine2') / 0.9, off('LeftUpLeg') / 1.3, off('RightUpLeg') / 1.3)
  }

  // ---- on the board, or on foot ----

  /** Moves on by one step while he is in charge of himself. */
  carry(surf: SurfPhysics, dt: number) {
    if (dt <= 0) return
    const { x, y, z } = this.deck.v
    this.support(surf, dt)
    if (this.fresh || !this.aim) return
    const { aim, was, deck, bones } = this
    if (surf.aloft) {
      // The lip throws him and the board alike. Only their weight is left out here; he feels that by himself.
      const { v } = bones.links[0]
      v.x += deck.v.x - x
      v.y += deck.v.y - y + G * dt
      v.z += deck.v.z - z
      bones.settle()
    }
    this.flying = surf.aloft
    this.since += dt
    const t = Math.min(1, this.since / this.span)
    const moving = this.since <= this.span * 1.5 ? 1 / this.span : 0
    this.sense(dt, this.mode === 'stand' || this.mode === 'done' ? 4 : 2)
    bones.begin()

    // Muscles: every joint towards the angle he means it to have, and moving as he means it to move.
    const goal: Record<string, Quat> = {}
    for (const { part: { bone } } of this.pieces) goal[bone] = blend(was!.turns[bone], aim.turns[bone], t)
    const standing = this.mode === 'stand' || this.mode === 'done' || this.mode === 'wade'
    this.weigh()
    const brace = 1 + 1.6 * (aim.brace ?? 0)
    for (const p of this.pieces) {
      if (!p.up) continue
      const b = p.part.bone
      const u = p.up.part.bone
      const rel = mul(conj(goal[u]), goal[b])
      const from = mul(conj(was!.turns[u]), was!.turns[b])
      const to = mul(conj(aim.turns[u]), aim.turns[b])
      const go = turn(toVector(mul(to, conj(from))), p.up.link.rot)
      const held = p.part.bone.endsWith('Foot') || p.part.bone.endsWith('Hand') ? aim.planted[b as End] : 0
      // Eyes and soles keep level with the world and the deck, whatever the rest of him is doing.
      const own = mul(p.up.link.rot, rel)
      const level = mul(deck.rot, goal[b])
      const at = b === 'Head' ? level : held > 0 ? blend(own, level, held) : own
      const leg = /Leg/.test(b)
      // With weight on them his legs are soft, to take the bumps. Swinging free, they are as quick as he can make them.
      const free = leg && standing ? 1 - aim.planted[b.startsWith('Left') ? 'LeftFoot' : 'RightFoot'] : 0
      this.muscle(p, at, atMost(vec(go.x * moving, go.y * moving, go.z * moving), 9 + 5 * free), dt, (1.7 + 0.9 * free) * aim.effort * (leg ? 1 : brace), leg && standing ? lerp(0.75, 1.35, free) : 1)
    }

    this.stand(t, moving, dt)
    this.touch(dt, (e) => aim.planted[e] < 0.5)
    this.soak(dt, 1, 0)
    bones.step(dt)
  }

  /** The board lies on the water, but it has weight: it takes a moment to rise, settle and tip. */
  private support(surf: SurfPhysics, dt: number) {
    const { deck, sea, tilt, tiltV } = this
    const { mode } = surf
    const standing = mode === 'stand' || mode === 'done'
    const prone = mode === 'prone'
    const afoot = mode === 'wade'
    const jump = hypot(surf.x - deck.at.x, surf.z - deck.at.z) > 2.5
    const from = this.loose ? this.plank.links[0] : undefined
    this.mode = mode
    const e = 0.55
    // Ripples too small for the ocean model, which a fast board rattles over all the same.
    this.clock += dt
    const chop = afoot ? 0 : 0.004 + 0.011 * smoothstep(2, 8, surf.speed) * (1 - surf.dive)
    const ripple = (x: number, z: number) => chop * (Math.sin(x * 2.9 + z * 1.3 + this.clock * 2.1) + 0.7 * Math.sin(z * 4.3 - x * 1.7 + this.clock * 2.7 + 1) + 0.5 * Math.sin(x * 6.1 + z * 3.7 - this.clock * 3.3))
    const h = (x: number, z: number) => sea.height(surf.x + x, surf.z + z) + ripple(surf.x + x, surf.z + z)
    // In the air the board keeps the tilt it left with, and its nose comes round to follow the way down.
    const n = surf.aloft ? this.soar(surf) : afoot ? UP : unit(vec(h(-e, 0) - h(e, 0), 2 * e, h(0, -e) - h(0, e)))
    this.dip = lerp(this.dip, clamp((this.lastDive - surf.dive) / Math.max(dt, 0.004), -1.5, 1.5), damp(6, dt))
    this.lastDive = surf.dive
    // How far a turn leans the board: just enough that gravity and the turn together push straight through it.
    const lean = standing ? -Math.atan(clamp((surf.turn * 1.7 * surf.speed) / G, -1.6, 1.6)) * 0.62 : 0
    const pitch = standing ? -0.07 + 0.07 * surf.trim : prone ? -0.03 - 0.4 * this.dip : afoot ? 0 : mode === 'sit' ? -0.13 : -0.02
    const y = surf.y + ripple(surf.x, surf.z) - (standing || afoot ? 0.02 : mode === 'sit' ? 0.015 : 0.035)
    if (from && !this.fresh) {
      // Taking hold of a board that has been floating free.
      this.loose = false
      Object.assign(tilt, afoot ? UP : turn(UP, from.rot))
      if (tilt.y < 0.3) Object.assign(tilt, n)
      Object.assign(tiltV, vec())
      this.heave = afoot ? 0 : clamp(from.at.y - y, -0.6, 0.6)
      this.heaveV = this.bank = this.pitch = 0
      this.lastY = y
      this.aim = this.was = undefined
      Object.assign(this.pull, vec())
    } else if (jump || this.fresh) {
      this.fresh = true
      this.loose = false
      this.aim = undefined
      Object.assign(tilt, n)
      Object.assign(tiltV, vec())
      Object.assign(this.pull, vec())
      this.heave = this.heaveV = this.bank = 0
      this.pitch = pitch
      this.lastY = y
    }
    const jolt = jump || this.fresh || !!from

    // Buoyancy is a spring; it can hold the board up, but only gravity brings it down.
    const rise = (y - this.lastY) / dt
    this.lastY = y
    if (jolt || afoot) this.heave = afoot ? 0 : this.heave
    else {
      // Measured from the surface, which is itself going up and down: a wave rising fast presses it in, a drop leaves it hanging.
      const lag = clamp(rise - this.lastRise, -0.6, 0.6) * 0.5
      this.heaveV += clamp(-260 * this.heave - 20 * this.heaveV, -1.6 * G, 5 * G) * dt - lag
      this.heave = clamp(this.heave + this.heaveV * dt, -0.2, 0.35)
    }
    this.lastRise = jolt ? 0 : rise
    const wn = 12
    for (const k of ['x', 'y', 'z'] as const) {
      tiltV[k] += (wn * wn * (n[k] - tilt[k]) - 1.7 * wn * tiltV[k]) * dt
      tilt[k] += tiltV[k] * dt
    }
    this.bank = lerp(this.bank, lean, damp(9, dt))
    this.pitch = lerp(this.pitch, pitch, damp(8, dt))
    const up = unit(tilt)
    const left = unit(cross(up, vec(Math.sin(surf.heading), 0, Math.cos(surf.heading))))
    const nose = cross(left, up)
    let q = facing(left, up, nose)
    q = mul(q, { x: 0, y: 0, z: Math.sin(this.bank / 2), w: Math.cos(this.bank / 2) })
    q = mul(q, { x: Math.sin(this.pitch / 2), y: 0, z: 0, w: Math.cos(this.pitch / 2) })
    const at = vec(surf.x, y + this.heave, surf.z)
    if (jolt) {
      Object.assign(deck.v, vec(surf.vx, 0, surf.vz))
      Object.assign(deck.w, vec())
    } else {
      const v = vec((at.x - deck.at.x) / dt, (at.y - deck.at.y) / dt, (at.z - deck.at.z) / dt)
      const k = damp(9, dt)
      for (const c of ['x', 'y', 'z'] as const) this.pull[c] = lerp(this.pull[c], clamp((v[c] - deck.v[c]) / dt, -40, 40), k)
      Object.assign(deck.v, v)
      const w = toVector(mul(q, conj(deck.rot)))
      Object.assign(deck.w, vec(w.x / dt, w.y / dt, w.z / dt))
    }
    Object.assign(deck.at, at)
    deck.rot = q
    // He leans into whatever the board is doing, so that his weight goes through his feet.
    // In the air he feels nothing at all, and stays over the board.
    const felt = surf.aloft ? tilt : vec(this.pull.x, Math.max(this.pull.y * 0.4 + G, 3), this.pull.z)
    Object.assign(this.weight, turn(unit(felt), conj(q)))
    this.load = lerp(this.load, long(vec(this.pull.x, this.pull.y + G, this.pull.z)) / G, damp(12, dt))
  }

  private flying = false
  private soar(surf: SurfPhysics) {
    const fast = Math.max(surf.speed, 2)
    const drop = clamp(-surf.vy / fast, -0.5, 0.55) // how steeply he is going down
    return unit(vec((surf.vx / fast) * drop, 1, (surf.vz / fast) * drop))
  }

  /** Legs, seat and belly: what holds his weight off the board, as far as his grip and strength allow. */
  private stand(t: number, moving: number, dt: number) {
    const { deck, bones, mode } = this
    const aim = this.aim!
    const was = this.was!
    const mix = (a: Vec3, b: Vec3) => vec(lerp(a.x, b.x, t), lerp(a.y, b.y, t), lerp(a.z, b.z, t))
    /** A point of the aim, out in the world, and how fast it is moving there. The deck has already moved on by this step; he has not. */
    const out = (a: Vec3, b: Vec3) => {
      const r = turn(mix(a, b), deck.rot)
      const own = turn(vec((b.x - a.x) * moving, (b.y - a.y) * moving, (b.z - a.z) * moving), deck.rot)
      const c = cross(deck.w, r)
      const v = vec(deck.v.x + c.x + own.x, deck.v.y + c.y + own.y, deck.v.z + c.z + own.z)
      return { at: add(add(deck.at, r), v, -dt), v }
    }
    const root = bones.links[0]
    const feet = clamp((aim.planted.LeftFoot + aim.planted.RightFoot) / 1.2, 0, 1)
    const hands = clamp(aim.planted.LeftHand + aim.planted.RightHand, 0, 1)
    const onFeet = mode === 'stand' || mode === 'done' || mode === 'wade'
    const normal = turn(UP, deck.rot)

    // Hips.
    {
      const h = out(was.hips, aim.hips)
      const w = onFeet ? (mode === 'wade' ? 13 : 10.5) : 13
      const z = onFeet ? 0.85 : 1
      const m = bones.mass * (onFeet ? 1 : lerp(1, 0.6, aim.lying))
      const kp = m * w * w
      const kd = m * 2 * z * w
      // He sees sideways pushes coming and braces for most of them. Bumps from below he takes with his knees.
      const see = onFeet ? 0.75 : 0.9
      // Falling together with the board he has no weight to hold up, and it has nothing to push him with.
      const px = this.flying ? 0 : this.pull.x * see
      const pz = this.flying ? 0 : this.pull.z * see
      const py = this.flying ? -G : onFeet ? this.pull.y * 0.35 : this.pull.y * see
      const wet = 1 - 0.85 * this.byBone.Hips.wet
      const g = kd + kp * dt
      const f = vec(
        kp * (h.at.x - root.at.x) + g * (h.v.x - root.v.x) + m * px,
        kp * (h.at.y - root.at.y) + g * (h.v.y - root.v.y) + m * (py + G * wet),
        kp * (h.at.z - root.at.z) + g * (h.v.z - root.v.z) + m * pz,
      )
      let k = 1
      if (onFeet) {
        // Feet can only push, and only slide so far before they slip. Hands on the rails and a belly on the wax hold him down as well.
        const lie = lerp(was.lying, aim.lying, t)
        // In the air there is nothing to push against, so he hooks his toes and keeps the board under him.
        const push = clamp(dot(f, normal), -900 * Math.max(0.6 * hands, lie, this.flying ? 1 : 0), LEGS * aim.effort)
        const side = add(f, normal, -dot(f, normal))
        const grip = Math.min(1, (WAX * Math.max(push, 0.35 * bones.mass * G) + 900 * Math.max(0.6 * hands, lie)) / Math.max(long(side), 1))
        const hold = Math.max(feet, 0.9 * hands, lie)
        k = hold * Math.min(1, grip + 0.15)
        const s = add(vec(normal.x * push * hold, normal.y * push * hold, normal.z * push * hold), side, grip * hold)
        Object.assign(f, s)
      } else {
        const most = lerp(700, 2400, aim.effort)
        k = Math.min(1, most / Math.max(long(f), 1))
        Object.assign(f, vec(f.x * k, f.y * k, f.z * k))
      }
      bones.push(root, vec(), f.x, f.y, f.z, dt * g * k)
      const q0 = mul(deck.rot, blend(was.turns.Hips, aim.turns.Hips, t))
      const go = turn(toVector(mul(aim.turns.Hips, conj(was.turns.Hips))), deck.rot)
      this.steer(root, q0, add(deck.w, atMost(go, 6 / Math.max(moving, 1)), moving), 7, onFeet ? 14 : 13, 600 * (1 + 1.6 * (aim.brace ?? 0)) * aim.effort * Math.max(onFeet ? Math.max(feet, hands, aim.lying) : 1, 0.2), dt)
    }
    // Chest, when he is lying on it, or holding it up on his arms.
    const prop = Math.max(aim.lying, onFeet || mode === 'climb' ? hands * (1 - 0.6 * feet) : 0)
    if (prop > 0.01) {
      const p = this.byBone.Spine2.link
      const h = out(was.chest, aim.chest)
      this.hold(p, vec(), h.at, h.v, 26 * prop, 12, 1300 * aim.effort, dt, 26 * prop * G)
    }
    // Hands and feet that have hold of something.
    for (const e of ENDS) {
      const on = lerp(was.planted[e], aim.planted[e], t)
      if (on < 0.02) continue
      const p = this.byBone[e]
      const h = out(was.ends[e], aim.ends[e])
      const foot = e.endsWith('Foot')
      this.hold(p.link, vec(), h.at, h.v, (foot ? 9 : 4) * on, foot ? (this.flying ? 75 : 55) : 38, (foot ? (this.flying ? 4500 : 2600) : 700) * on, dt, 0)
      if (foot) this.steer(p.link, mul(deck.rot, blend(was.turns[e], aim.turns[e], t)), deck.w, 0.12 * on, 40, 90 * on, dt)
    }
  }

  /** A spring from a point of a bone to somewhere in the world, as if it carried `mass`, with a limit to its strength. */
  private hold(l: Link, s: Vec3, to: Vec3, v: Vec3, mass: number, w: number, most: number, dt: number, lift: number) {
    const now = this.bones.speed(l, s, vec())
    const kp = mass * w * w
    const g = mass * 2 * w + kp * dt
    const x = kp * (to.x - l.at.x - s.x) + g * (v.x - now.x)
    const y = kp * (to.y - l.at.y - s.y) + g * (v.y - now.y) + lift
    const z = kp * (to.z - l.at.z - s.z) + g * (v.z - now.z)
    const k = Math.min(1, most / Math.max(hypot(x, y, z), 1e-6))
    this.bones.push(l, s, x * k, y * k, z * k, dt * g * k)
  }

  /** The same for which way a bone faces. */
  private steer(l: Link, to: Quat, w: Vec3, heft: number, quick: number, most: number, dt: number) {
    const e = add(toVector(mul(to, conj(l.rot))), w, -dt)
    const kp = heft * quick * quick
    const g = heft * 2 * quick + kp * dt
    const x = kp * e.x + g * (w.x - l.w.x)
    const y = kp * e.y + g * (w.y - l.w.y)
    const z = kp * e.z + g * (w.z - l.w.z)
    const k = Math.min(1, most / Math.max(hypot(x, y, z), 1e-6))
    this.bones.twist(l, x * k, y * k, z * k, dt * g * k)
  }

  /** How heavy each limb hangs from its joint just now, so that muscles can carry it without thinking. */
  private weigh() {
    for (const p of this.pieces) {
      p.under = p.link.mass * (1 - 0.95 * p.wet)
      p.low.x = (p.link.at.x + p.link.c.x) * p.under
      p.low.y = 0
      p.low.z = (p.link.at.z + p.link.c.z) * p.under
    }
    for (let i = this.pieces.length - 1; i > 0; i--) {
      const p = this.pieces[i]
      p.up!.under += p.under
      p.up!.low.x += p.low.x
      p.up!.low.z += p.low.z
    }
  }

  /** One joint's muscles, pulling towards an angle only so hard; tendons and bone stop it going where it cannot. */
  private muscle(p: Piece, to: Quat, go: Vec3, dt: number, tone: number, quick = 1) {
    const { link: l, part } = p
    const u = p.up!.link
    const e = atMost(add(toVector(mul(to, conj(l.rot))), go, -dt), 0.9)
    const w = p.quick * quick
    const kp = p.heft * w * w
    const kd = p.heft * 2 * 0.95 * w
    const g = kd + kp * dt
    const lx = p.low.x - l.at.x * p.under
    const lz = p.low.z - l.at.z * p.under
    l.pull.x = kp * e.x + g * (go.x - l.w.x + u.w.x) - lz * G
    l.pull.y = kp * e.y + g * (go.y - l.w.y + u.w.y)
    l.pull.z = kp * e.z + g * (go.z - l.w.z + u.w.z) + lx * G
    l.give = dt * g
    l.most = part.strength * tone
    const now = toVector(mul(conj(u.rot), l.rot))
    const free = within(part, now)
    if (!free) return
    const back = toVector(mul(mul(u.rot, fromVector(free)), conj(l.rot)))
    const n = long(back)
    if (n < 1e-4) return
    const d = vec(back.x / n, back.y / n, back.z / n)
    const ks = Math.max(p.heft * 3600, part.strength * 9) // bone and tendon beat muscle and grip
    const gs = Math.max(p.heft * 90, ks * 0.03) + ks * dt
    const push = ks * n - gs * dot(d, sub(l.w, u.w))
    if (push <= 0) return
    Object.assign(l.stop, vec(d.x * push, d.y * push, d.z * push))
    Object.assign(l.stopAxis, d)
    l.stopGive = dt * gs
  }

  // ---- falling ----

  /** Loses his footing. He and the board go on exactly as they were moving; only what holds them together is gone. */
  start(from: SurfPhysics) {
    const { deck } = this
    if (this.fresh || !this.aim) {
      // Nobody has said how he was standing.
      this.support(from, 1 / 120)
      this.place(upright(this.pieces.map((p) => p.part)))
    }
    this.loose = true
    this.time = this.soaked = 0
    this.slip = 1
    const { fall } = from
    const b = this.plank.links[0]
    Object.assign(b.at, deck.at)
    b.rot = deck.rot
    Object.assign(b.v, deck.v)
    Object.assign(b.w, deck.w)
    if (fall === 'balance') {
      // The board shoots out from under him, away from the way he leans.
      const side = turn(vec(from.turn > 0 ? 1 : -1, 0, 0.4), deck.rot)
      Object.assign(b.v, add(b.v, side, 1.6))
    }
    this.fall = fall
    this.plank.settle()
    for (const p of this.pieces) for (const f of p.floats) f.top = -99
  }
  private fall: SurfPhysics['fall'] = 'balance'

  step(dt: number) {
    const { bones, plank } = this
    this.time += dt
    const { time } = this
    const head = this.byBone.Head
    this.soaked = head.wet > 0.5 || this.soaked > 0 ? this.soaked + dt : 0
    this.slip = Math.max(0, 1 - time / (this.fall === 'nose' ? 0.24 : 0.12))
    this.sense(dt, 1)
    bones.begin()
    plank.begin()
    this.weigh()
    this.react(dt)
    this.touch(dt, () => true)
    this.bump(dt)
    // Foam is half air and holds nobody up; later he swims for the light. The falling lip drives everything down before it lets go.
    this.soak(dt, lerp(0.7, 1.15, smoothstep(0.9, 1.6, time)), 1.2 * Math.exp(-((time / 0.9) ** 4)))
    this.drift(dt)
    this.tether(dt)
    bones.step(dt)
    plank.step(dt)
    const at = bones.links[0].at
    const b = plank.links[0]
    const nose = turn(vec(0, 0, 1), b.rot)
    return { x: at.x, y: at.y, z: at.z, heading: Math.atan2(nose.x, nose.z), board: b.at }
  }

  /** What anyone does without thinking: fight for balance, get the hands out, cover up, then make for the air. */
  private react(dt: number) {
    const { time, soaked } = this
    const chest = this.byBone.Spine2.link
    const front = turn(vec(0, 0, 1), chest.rot)
    const down = unit(vec(chest.v.x * 0.35, chest.v.y - 2.5, chest.v.z * 0.35))
    const ahead = smoothstep(-0.35, 0.35, dot(front, down))
    const fallen = smoothstep(0.16, 0.42, time)
    const curled = smoothstep(0, 0.22, soaked)
    const rising = smoothstep(1.15, 1.6, soaked)
    const top = this.sea.height(chest.at.x, chest.at.z)
    const deep = top - this.byBone.Head.link.at.y
    const up = rising * smoothstep(0.35, 0, deep)
    const stroke = swim(time)
    const rest = tread(time)
    const tone = lerp(1.35, 0.95, curled * (1 - rising))
    for (const p of this.pieces) {
      if (!p.up) continue
      const b = p.part.bone
      const mixed = (k: 'x' | 'y' | 'z') => {
        const meet = lerp(SITBACK[b][k], REACH[b][k], ahead)
        const dry = lerp(BRACE[b][k], meet, fallen)
        return lerp(lerp(dry, COVER[b][k], curled), lerp(stroke[b][k], rest[b][k], up), rising)
      }
      const goal = mul(p.up.link.rot, fromVector(vec(mixed('x'), mixed('y'), mixed('z'))))
      this.muscle(p, goal, vec(), dt, tone, lerp(0.8, 0.62, curled))
    }
    if (this.slip > 0) {
      // For an instant his feet still have hold of the deck, and go where it goes.
      const b = this.plank.links[0]
      for (const e of ['LeftFoot', 'RightFoot'] as const) {
        const { link } = this.byBone[e]
        const s = sub(link.at, b.at)
        const v = this.plank.speed(b, s, vec())
        const g = 900 * this.slip
        const now = link.v
        const f = vec(g * (v.x - now.x), g * (v.y - now.y), g * (v.z - now.z))
        const k = Math.min(1, (650 * this.slip) / Math.max(long(f), 1))
        this.bones.push(link, vec(), f.x * k, f.y * k, f.z * k, dt * g * k)
        this.plank.push(b, s, -f.x * k, -f.y * k, -f.z * k, dt * g * k)
      }
    }
    if (rising > 0) {
      // Arms and legs drive him up to the air, then across to his board.
      const board = this.plank.links[0].at
      const to = vec(board.x - chest.at.x, 0, board.z - chest.at.z)
      const far = long(to)
      const want = unit(vec(to.x * 0.5 * (1 - 0.6 * smoothstep(0, 0.5, deep)), clamp(deep + 0.12, -0.2, 1) * 2, to.z * 0.5))
      const pace = deep > 0.15 ? 1.5 : 0.9 * smoothstep(0.5, 1.1, far)
      const wet = this.byBone.Spine2.wet
      const g = 240
      const f = vec(g * (want.x * pace - chest.v.x), g * (want.y * pace - chest.v.y), g * (want.z * pace - chest.v.z))
      const k = Math.min(1, 260 / Math.max(long(f), 1)) * rising * wet
      this.bones.push(chest, vec(), f.x * k, f.y * k, f.z * k, dt * g * k)
      // Head up, facing where he is going.
      const lying = 0.9 * smoothstep(0.15, 0.7, far) * (1 - up)
      const ahead = far > 0.1 ? unit(to) : front
      const spine = unit(add(vec(0, 1, 0), ahead, lying))
      const left = unit(cross(spine, add(ahead, UP, -lying)))
      this.steer(chest, facing(left, spine, cross(left, spine)), vec(), 5, 5, 85 * rising * Math.max(wet, 0.3), dt)
    }
  }

  /** The board on its own: it stops dead if its nose is buried, and is handed the right way up at the end. */
  private drift(dt: number) {
    const { plank, time } = this
    const b = plank.links[0]
    if (this.fall === 'nose' && time < 0.4) {
      const nose = turn(vec(0, 0, 1.05), b.rot)
      const v = plank.speed(b, nose, vec())
      const g = 130 * (1 - time / 0.4)
      plank.push(b, nose, -g * v.x, -90 * (1 - time / 0.4), -g * v.z, dt * g)
    }
    const near = long(sub(b.at, this.bones.links[0].at))
    const righted = smoothstep(1.7, 2.3, time) * smoothstep(3, 1.6, near)
    if (righted > 0) {
      const up = turn(UP, b.rot)
      const flat = vec(turn(vec(0, 0, 1), b.rot).x, 0, turn(vec(0, 0, 1), b.rot).z)
      const left = unit(cross(UP, long(flat) > 0.1 ? unit(flat) : vec(0, 0, 1)))
      const q = facing(left, UP, cross(left, UP))
      this.pushBoard(q, righted * (up.y < 0 ? 60 : 40), dt)
    }
  }
  private pushBoard(to: Quat, most: number, dt: number) {
    const l = this.plank.links[0]
    const e = toVector(mul(to, conj(l.rot)))
    const kp = 90
    const g = 26 + kp * dt
    const t = vec(kp * e.x - g * l.w.x, kp * e.y - g * l.w.y, kp * e.z - g * l.w.z)
    const k = Math.min(1, most / Math.max(long(t), 1e-6))
    this.plank.twist(l, t.x * k, t.y * k, t.z * k, dt * g * k)
  }

  /** The leash: slack until it is not, then stretchy. At the end he hauls the board in by it. */
  private tether(dt: number) {
    const foot = this.byBone.RightFoot.link
    const b = this.plank.links[0]
    const s = turn(vec(0, 0.05, -1.1), b.rot)
    const d = sub(add(b.at, s), foot.at)
    const n = long(d)
    const reach = lerp(LEASH, 1.1, smoothstep(1.7, 2.7, this.time))
    if (n <= reach) return
    const u = vec(d.x / n, d.y / n, d.z / n)
    const apart = dot(u, sub(this.plank.speed(b, s, vec()), foot.v))
    const k = 420
    const g = 45 + k * dt
    const f = Math.min(k * (n - reach) + g * apart, 900)
    if (f <= 0) return
    this.bones.press(foot, vec(), u, f, dt * g)
    this.plank.press(b, s, vec(-u.x, -u.y, -u.z), f, dt * g)
  }

  // ---- what he touches ----

  /** The board and the sand push back on whatever is pressed into them. */
  private touch(dt: number, free: (e: End) => boolean) {
    const b = this.board
    const back = conj(b.rot)
    const n = vec()
    for (const p of this.pieces) {
      const { link: l, part } = p
      const end = part.bone as End
      const holding = ENDS.includes(end) && !free(end)
      for (const f of p.floats) {
        const s = turn(f.point, l.rot)
        const at = add(l.at, s)
        const in_ = f.sand + f.radius - at.y
        if (in_ > 0 && this.mode !== 'stand') this.stop(l, s, UP, in_, vec(), dt, holding ? 0.2 : 1)
        if (holding || this.mode === 'wade') continue
        const local = turn(sub(at, b.at), back)
        const depth = into(local, f.radius * 0.85, n)
        if (depth <= 0 || depth > 0.2) continue
        if (!this.loose && n.y < 0) {
          // A hand still under the board as he gets up comes out round the rail; it is not pinned there.
          const side = Math.sign(local.x) || 1
          this.bones.push(l, s, ...triple(turn(vec(side * 140, 0, 0), b.rot)))
          continue
        }
        const out = turn(n, b.rot)
        const v = this.loose ? this.plank.speed(this.plank.links[0], sub(at, b.at), vec()) : add(this.deck.v, cross(this.deck.w, sub(at, b.at)))
        const pushed = this.stop(l, s, out, depth, v, dt, 1)
        if (this.loose && pushed) this.plank.push(this.plank.links[0], sub(at, b.at), -out.x * pushed, -out.y * pushed, -out.z * pushed, dt * 300)
      }
    }
    if (this.loose) for (const f of this.hull) {
      const l = this.plank.links[0]
      const s = turn(f.point, l.rot)
      const in_ = f.sand + f.radius - l.at.y - s.y
      if (in_ <= 0) continue
      const v = this.plank.speed(l, s, vec())
      const g = 90 + 6000 * dt
      const push = 6000 * Math.min(in_, 0.1) - g * v.y
      if (push > 0) this.plank.press(l, s, UP, push, dt * g)
      this.plank.push(l, s, -30 * v.x, 0, -30 * v.z, dt * 30)
    }
  }

  /** A surface: stiff, and rough. Returns how hard it pushed. */
  private stop(l: Link, s: Vec3, out: Vec3, depth: number, moving: Vec3, dt: number, k: number) {
    const v = sub(this.bones.speed(l, s, vec()), moving)
    const kp = 16000 * k
    const g = 500 * k + kp * dt
    const push = kp * Math.min(depth, 0.08) - g * dot(v, out)
    if (push <= 0) return 0
    this.bones.press(l, s, out, push, dt * g)
    const slide = add(v, out, -dot(v, out))
    const rough = Math.min(200, (0.45 * push) / Math.max(long(slide), 0.02))
    this.bones.push(l, s, -slide.x * rough, -slide.y * rough, -slide.z * rough, dt * rough)
    return push
  }

  /** Arms and legs are not ghosts: they bump into each other and into the rest of him. */
  private bump(dt: number) {
    for (const [a, b, r] of this.pairs) {
      const m = sub(add(b.link.at, b.link.c), add(a.link.at, a.link.c))
      if (dot(m, m) > 0.7) continue
      const p0 = add(a.link.at, turn(a.floats[0].point, a.link.rot))
      const p1 = add(a.link.at, turn(a.floats[1].point, a.link.rot))
      const q0 = add(b.link.at, turn(b.floats[0].point, b.link.rot))
      const q1 = add(b.link.at, turn(b.floats[1].point, b.link.rot))
      const [x, y] = nearest(p0, p1, q0, q1)
      const d = sub(y, x)
      const n = long(d)
      if (n >= r || n < 1e-5) continue
      const u = vec(d.x / n, d.y / n, d.z / n)
      const sa = sub(x, a.link.at)
      const sb = sub(y, b.link.at)
      const closing = dot(u, sub(this.bones.speed(b.link, sb, vec()), this.bones.speed(a.link, sa, vec())))
      const kp = 9000
      const g = 130 + kp * dt
      const push = kp * Math.min(r - n, 0.06) - g * closing
      if (push <= 0) continue
      this.bones.press(b.link, sb, u, push, dt * g)
      this.bones.press(a.link, sa, vec(-u.x, -u.y, -u.z), push, dt * g)
    }
  }

  // ---- the water ----

  /** Looks up what the sea is doing round him. It is the slow part and changes little from step to step, so it is shared out. */
  private sense(dt: number, share: number) {
    this.odd++
    const now = (i: number) => (i + this.odd) % (share * 2) === 0 || this.time < dt * 1.5
    let i = 0
    for (const p of this.pieces) for (const f of p.floats) if (now(i++)) this.feel(p.link, f)
    if (this.loose) for (const f of this.hull) if (now(i++)) this.feel(this.plank.links[0], f)
  }

  private feel(l: Link, f: Float) {
    const { sea, water } = this
    const r = turn(f.point, l.rot)
    const x = l.at.x + r.x
    const z = l.at.z + r.z
    f.top = sea.height(x, z)
    if (this.mode === 'wade' || this.loose) f.sand = f.top - sea.depth(x, z)
    else f.sand = -99
    if (f.top < l.at.y + r.y - f.radius - 0.1) return
    sea.velocity(x, z, water)
    f.x = water.x
    f.y = water.y
    f.z = water.z
    f.churn = sea.turbulence(x, z) * 3.4
  }

  /** Water holds up, slows, carries and rolls every part it touches. */
  private soak(dt: number, lift: number, plunge: number) {
    for (const p of this.pieces) {
      let wet = 0
      for (const f of p.floats) wet += this.flow(this.bones, p.link, f, lift, plunge, dt) / p.floats.length
      if (wet > 0.35 && p.wet <= 0.35) {
        const { at, v } = p.link
        const m = turn(p.mid, p.link.rot)
        const speed = hypot(v.x * 0.5, v.y, v.z * 0.5)
        if (this.loose && v.y < -0.8 && this.splashes.length < 40) this.splashes.push({ x: at.x + m.x, y: at.y + m.y, z: at.z + m.z, speed, size: p.part.radius })
      }
      p.wet = wet
    }
    if (this.loose) for (const f of this.hull) this.flow(this.plank, this.plank.links[0], f, 1, plunge, dt)
  }

  /** The water's push on one point of a body. Returns how deep in it the point is: 0 dry, 1 covered. */
  private flow(bones: Bones, l: Link, f: Float, lift: number, plunge: number, dt: number) {
    const s = turn(f.point, l.rot)
    const x = l.at.x + s.x
    const y = l.at.y + s.y
    const z = l.at.z + s.z
    const under = f.top - y
    const wet = clamp(under / (2 * f.radius) + 0.5, 0, 1)
    if (wet === 0) return 0
    const calm = Math.exp(-Math.max(under, 0) / 2.5)
    // White water is full of eddies: some about as big as he is, which roll him, and smaller ones that pull his limbs about.
    const churn = f.churn * calm
    const t = this.time * 5
    const v = bones.speed(l, s, vec())
    const ux = f.x * calm + churn * (Math.sin(z * 2.1 + t) + 0.3 * Math.sin(y * 6.3 - t * 1.7 + z * 4.1)) - v.x
    const uy = f.y * calm + churn * (Math.sin(x * 1.9 - t * 1.3 + 2) + 0.3 * Math.sin(z * 5.7 + t * 2.1) - plunge) - v.y
    const uz = f.z * calm + churn * (0.6 * Math.sin(y * 2.3 + t * 0.8 + 4) + 0.3 * Math.sin(x * 6.1 + t * 1.9 + 1)) - v.z
    const k = 0.5 * WATER * 1.1 * f.area * (0.35 + hypot(ux, uy, uz)) * wet
    // Water has to be shoved aside before a limb can move, which makes it heavier to swing about.
    const aside = 0.7 * WATER * f.volume * wet
    bones.push(l, s, k * ux, k * uy + WATER * G * f.volume * lift * wet, k * uz, dt * k + aside)
    return wet
  }
}

/** The rotation whose axes are these three. */
function facing(x: Vec3, y: Vec3, z: Vec3): Quat {
  const t = x.x + y.y + z.z
  if (t > 0) {
    const s = 2 * Math.sqrt(1 + t)
    return { x: (y.z - z.y) / s, y: (z.x - x.z) / s, z: (x.y - y.x) / s, w: s / 4 }
  }
  if (x.x > y.y && x.x > z.z) {
    const s = 2 * Math.sqrt(1 + x.x - y.y - z.z)
    return { x: s / 4, y: (y.x + x.y) / s, z: (z.x + x.z) / s, w: (y.z - z.y) / s }
  }
  if (y.y > z.z) {
    const s = 2 * Math.sqrt(1 + y.y - x.x - z.z)
    return { x: (y.x + x.y) / s, y: s / 4, z: (z.y + y.z) / s, w: (z.x - x.z) / s }
  }
  const s = 2 * Math.sqrt(1 + z.z - x.x - y.y)
  return { x: (z.x + x.z) / s, y: (z.y + y.z) / s, z: s / 4, w: (x.y - y.x) / s }
}

/** The closest points of two lines from end to end. */
function nearest(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3): [Vec3, Vec3] {
  const d = sub(p1, p0)
  const e = sub(q1, q0)
  const r = sub(p0, q0)
  const a = dot(d, d) + 1e-9
  const c = dot(e, e) + 1e-9
  const b = dot(d, e)
  const f = dot(e, r)
  const g = dot(d, r)
  let s = clamp((b * f - g * c) / Math.max(a * c - b * b, 1e-9), 0, 1)
  const t = clamp((b * s + f) / c, 0, 1)
  s = clamp((b * t - g) / a, 0, 1)
  return [add(p0, d, s), add(q0, e, t)]
}

/** Stood at rest on the deck, for when nobody has said otherwise. */
export function upright(body: Part[]): Aim {
  const at = (b: string) => add(body.find((p) => p.bone === b)!.joint, UP, 0.08)
  return {
    hips: at('Hips'), chest: at('Spine2'), turns: Object.fromEntries(body.map((p) => [p.bone, STILL])),
    ends: Object.fromEntries(ENDS.map((e) => [e, at(e)])) as Aim['ends'], planted: { LeftHand: 0, RightHand: 0, LeftFoot: 1, RightFoot: 1 }, lying: 0, effort: 1,
  }
}

/** The nearest angles this joint can really take, or undefined if it is within its range. */
export function within(p: Part, now: Vec3): Vec3 | undefined {
  if (p.bone.endsWith('ForeArm')) {
    const s = p.bone.startsWith('Left') ? 1 : -1
    const h = vec(ELBOW.axis.x, ELBOW.axis.y * s, ELBOW.axis.z * s)
    const bent = dot(now, h)
    const a = clamp(bent, ELBOW.least, ELBOW.most)
    // Whatever is not bending is twist of the forearm, and there is only a little of that.
    const o = add(now, h, -bent)
    const off = long(o)
    const k = off > 0.35 ? 0.35 / off : 1
    return a === bent && k === 1 ? undefined : add(vec(h.x * a, h.y * a, h.z * a), o, k)
  }
  const c = vec(clamp(now.x, p.least.x, p.most.x), clamp(now.y, p.least.y, p.most.y), clamp(now.z, p.least.z, p.most.z))
  return c.x === now.x && c.y === now.y && c.z === now.z ? undefined : c
}
