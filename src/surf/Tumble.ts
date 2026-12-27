import RAPIER from '@dimforge/rapier3d-compat'
import { G, clamp, lerp, smoothstep, type Vec3 } from '../core/math.ts'
import type { OceanSampler } from '../ocean/types.ts'
import { BODY, BRACE, COVER, ELBOW, conj, fromVector, mul, swim, toVector, turn, type Part, type Quat } from './body.ts'
import type { LooseBodies, SurfPhysics } from './SurfPhysics.ts'

const LEASH = 2.4
const WATER = 1000 // kg per cubic metre
const FLESH = 1035 // a little heavier than water; it is the air in his chest that floats him
const LUNGS = 0.005 // cubic metres

/** Something hitting the water, for whoever makes the splash. */
export type Splash = { x: number; y: number; z: number; speed: number; size: number }
/** How he was holding himself when he fell: where his hips were, and which way each part faced. */
export type BodyPose = { hips: Vec3; turns: Record<string, Quat>; board?: { at: Vec3; rot: Quat } }

type Piece = Part & { body: RAPIER.RigidBody; up: Piece | undefined; beyond: RAPIER.RigidBody[]; wet: number; mid: Vec3; floats: Float[] }
/** A point the water pushes on: its size, its share of the body, and what the sea was last doing there. */
type Float = { point: Vec3; radius: number; volume: number; area: number; mass: number; top: number; x: number; y: number; z: number; churn: number }
const float = (point: Vec3, radius: number, volume: number, area: number, mass: number): Float => ({ point, radius, volume, area, mass, top: 0, x: 0, y: 0, z: 0, churn: 0 })

const TORSO = (2 << 16) | (1 | 4 | 8)
const LIMB = (4 << 16) | (1 | 2 | 4 | 8)
const PLANK = (8 << 16) | (1 | 2 | 4)
const GROUND = (1 << 16) | 0xffff

/**
 * Wipeouts. He is sixteen rigid pieces with real weights, joined at joints that bend only as far as real ones, and muscles
 * that pull towards what he is trying to do: throw his arms out, cover his head, swim up. Everything else (which way he falls,
 * what hits first, how the wave rolls him) comes from gravity and the same water that OceanSampler describes to everything else.
 */
export class Tumble implements LooseBodies {
  private world = new RAPIER.World({ x: 0, y: -G, z: 0 })
  private sea: OceanSampler
  private pieces: Piece[] = []
  private plank: RAPIER.RigidBody | undefined
  // Lighter than the water it has to push out of its way, so it swings about as if heavier than it is.
  private hull = [-1, -0.35, 0.35, 1].flatMap((z) => [-0.2, 0.2].map((x) => float({ x, y: 0, z }, 0.09, 0.075 / 8, 0.075, 6)))
  private time = 0
  private turn = 0
  private soaked = 0 // seconds since his head went under
  private water: Vec3 = { x: 0, y: 0, z: 0 }
  /** What hit the water since this was last emptied. */
  readonly splashes: Splash[] = []
  /** Asked at the moment he falls. Without an answer he falls from standing. */
  pose: (() => BodyPose) | undefined

  static async load(sea: OceanSampler) {
    await RAPIER.init()
    return new Tumble(sea)
  }

  private constructor(sea: OceanSampler) {
    this.sea = sea
    this.world.integrationParameters.numSolverIterations = 8
    // The sand slopes up to the beach; see sandHeight().
    const tilt = Math.atan(0.029) / 2
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(400, 1, 200).setTranslation(0, -1 - 104 * 0.029, 0).setRotation({ x: -Math.sin(tilt), y: 0, z: 0, w: Math.cos(tilt) })
        .setFriction(0.8).setCollisionGroups(GROUND),
    )
  }

  /** Runs a wipeout nobody sees, so the first real one does not stall while the engine compiles. */
  rehearse(from: SurfPhysics) {
    const { pose } = this
    this.pose = undefined
    this.start(from)
    for (let i = 0; i < 30; i++) this.step(1 / 60)
    this.clear()
    this.pose = pose
  }

  start(from: SurfPhysics) {
    this.clear()
    this.time = this.soaked = 0
    const { x, y, z, vx, vz, heading, fall } = from
    const facing: Quat = { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    const pose = this.pose?.() ?? { hips: { x, y: y + 0.95, z }, turns: {} }

    // How it starts. A buried nose stops the board and he goes over the front, his head faster than his feet.
    // White water takes the feet first and he goes down backwards. Off balance, he goes over the rail.
    const speed = Math.hypot(vx, vz)
    const loose = () => (Math.random() - 0.5) * 1.2
    const lean = Math.sign(from.turn) || (Math.random() < 0.5 ? -1 : 1)
    const pitch = (fall === 'nose' ? 0.9 + speed * 0.32 : fall === 'foam' ? -0.6 - speed * 0.12 : 0.3) + loose() * 0.5
    const roll = lean * (fall === 'nose' ? 0.4 : 1.1) + loose() * 0.5
    const spin: Vec3 = { x: fz * pitch - fx * roll, y: loose() * 0.8, z: -fx * pitch - fz * roll }
    const share = fall === 'nose' ? 0.7 : 1

    const made = new Map<string, Piece>()
    for (const p of BODY) {
      const up = p.parent ? made.get(p.parent) : undefined
      const rot = pose.turns[p.bone] ?? facing
      let at = pose.hips
      if (up) {
        const o = up.body.translation()
        const r = turn(sub(p.joint, up.joint), up.body.rotation())
        at = { x: o.x + r.x, y: o.y + r.y, z: o.z + r.z }
      }
      // The whole man turns as one about his feet; what happens to each part after that is its own affair.
      const r = { x: at.x - x, y: at.y - y, z: at.z - z }
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(at.x, at.y, at.z).setRotation(rot)
          .setLinvel(vx * share + spin.y * r.z - spin.z * r.y, 0.35 + spin.z * r.x - spin.x * r.z, vz * share + spin.x * r.y - spin.y * r.x)
          .setAngvel(spin).setCanSleep(false).setCcdEnabled(true).setAngularDamping(0.15),
      )
      const a = sub(p.from, p.joint)
      const b = sub(p.to, p.joint)
      const d = sub(b, a)
      const length = Math.hypot(d.x, d.y, d.z)
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }
      const torso = !p.parent || p.bone.startsWith('Spine') || p.bone === 'Head'
      this.world.createCollider(
        RAPIER.ColliderDesc.capsule(length / 2, p.radius).setTranslation(mid.x, mid.y, mid.z).setRotation(yTo(d, length)).setMass(p.mass)
          .setFriction(0.35).setRestitution(0.05).setCollisionGroups(torso ? TORSO : LIMB),
        body,
      )
      const reach = length + 2 * p.radius
      const room = (p.mass / FLESH + (p.bone === 'Spine2' ? LUNGS : 0)) / 2
      const piece: Piece = {
        ...p, body, up, mid, beyond: [], wet: 0,
        floats: [a, b].map((e) => float(e, p.radius, room, p.radius * reach, p.mass / 2)),
      }
      if (up) {
        const socket = sub(p.joint, up.joint)
        const hinge = p.bone.endsWith('ForeArm') ? elbow(p.bone) : p.bone.endsWith('Leg') && !p.bone.endsWith('UpLeg') ? { x: 1, y: 0, z: 0 } : undefined
        const j = this.world.createImpulseJoint(hinge ? RAPIER.JointData.revolute(socket, HERE, hinge) : RAPIER.JointData.spherical(socket, HERE), up.body, body, true)
        j.setContactsEnabled(false)
        if (hinge) (j as RAPIER.RevoluteImpulseJoint).setLimits(hinge.x === 1 ? p.least.x : ELBOW.least, hinge.x === 1 ? p.most.x : ELBOW.most)
      }
      for (let q: Piece | undefined = piece; q; q = q.up) q.beyond.push(body)
      made.set(p.bone, piece)
      this.pieces.push(piece)
    }

    // The board: stopped and stood on its nose, or shot forward by the foam.
    const kick = fall === 'nose' ? { push: 0.4, up: 0.5, spin: 2.2 } : fall === 'foam' ? { push: 1.1, up: 1.4, spin: -1.4 } : { push: 0.9, up: 0.4, spin: -0.6 }
    const plank = pose.board ?? { at: { x, y: y + 0.02, z }, rot: facing }
    const board = this.plank = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(plank.at.x, plank.at.y, plank.at.z).setRotation(plank.rot).setLinvel(vx * kick.push, kick.up, vz * kick.push)
        .setAngvel({ x: fz * kick.spin - fx * lean * 2, y: loose(), z: -fx * kick.spin - fz * lean * 2 }).setCanSleep(false).setCcdEnabled(true),
    )
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.27, 0.035, 1.2).setMass(11).setFriction(0.3).setRestitution(0.2).setCollisionGroups(PLANK), board)
    this.world.createImpulseJoint(RAPIER.JointData.rope(LEASH, { x: 0, y: 0, z: 0 }, { x: 0, y: 0.05, z: -1.1 }), made.get('RightFoot')!.body, board, true)
  }

  step(dt: number) {
    this.time += dt
    const head = this.pieces.find((p) => p.bone === 'Head')!
    this.soaked = head.wet > 0.5 || this.soaked > 0 ? this.soaked + dt : 0
    // Limbs are light and white water is strong, so it is worked out in halves.
    this.world.timestep = dt / 2
    // Half of the points each time: the sea changes little in a hundredth of a second.
    this.turn = 1 - this.turn
    const now = (i: number) => this.time <= dt * 1.5 || i % 2 === this.turn
    this.pieces.forEach((p, i) => { if (now(i)) for (const f of p.floats) this.feel(p.body, f) })
    this.hull.forEach((f, i) => { if (now(i)) this.feel(this.plank!, f) })
    for (let i = 0; i < 2; i++) {
      this.soak(dt / 2) // first, so that his joints answer what the water has just done to them
      this.flex(dt / 2)
      this.world.step()
    }
    this.settle()
    const at = this.rider.at
    const nose = turn({ x: 0, y: 0, z: 1 }, this.plank!.rotation())
    return { x: at.x, y: at.y, z: at.z, heading: Math.atan2(nose.x, nose.z) }
  }

  /** Muscles pull each joint towards where he wants it, only so hard; tendons and bone stop it going where it cannot. */
  private flex(dt: number) {
    const { time, soaked } = this
    // He fights it until the water takes him, then curls up and goes with it, then swims.
    const rising = smoothstep(1.5, 2.0, soaked)
    const curled = smoothstep(0, 0.3, soaked) * (1 - rising)
    const stroke = rising > 0 ? swim(time) : BRACE
    const tone = lerp(lerp(0.55, 0.30, smoothstep(0, 0.4, soaked)), 0.6, rising)
    for (const c of this.pieces) {
      const p = c.up
      if (!p) continue
      const qp = p.body.rotation()
      const back = conj(qp)
      const rel = mul(back, c.body.rotation())
      const now = toVector(rel)
      const wp = p.body.angvel()
      const wc = c.body.angvel()
      const w = turn({ x: wc.x - wp.x, y: wc.y - wp.y, z: wc.z - wp.z }, back)

      const a = BRACE[c.bone]
      const b = COVER[c.bone]
      const s = stroke[c.bone]
      const goal = { x: lerp(lerp(a.x, b.x, curled), s.x, rising), y: lerp(lerp(a.y, b.y, curled), s.y, rising), z: lerp(lerp(a.z, b.z, curled), s.z, rising) }
      const to = toVector(mul(fromVector(goal), conj(rel)))
      const pull = 1 - Math.exp(-dt * 26)
      const stiff = hold(p.body, c.body, c.body.translation())
      const world = (x: number, y: number, z: number) => turn({ x, y, z }, qp)
      // As hard as it takes, up to as hard as he can.
      const want = apply(stiff, world((to.x * 9 - w.x) * pull, (to.y * 9 - w.y) * pull, (to.z * 9 - w.z) * pull))
      const most = (c.strength * tone * dt) / Math.max(c.strength * tone * dt, Math.hypot(want.x, want.y, want.z), 1e-9)
      const loose = 1 - Math.exp(-dt * 2.5) // slack flesh still damps
      const slack = apply(stiff, world(-w.x * loose, -w.y * loose, -w.z * loose))
      const twist = { x: want.x * most + slack.x, y: want.y * most + slack.y, z: want.z * most + slack.z }
      const free = within(c, now)
      if (free) {
        // Tendons and bone: stop whatever is still bending it the wrong way, and ease it back.
        const e = toVector(mul(fromVector(free), conj(rel)))
        const n = Math.hypot(e.x, e.y, e.z)
        if (n > 1e-4) {
          const u = { x: e.x / n, y: e.y / n, z: e.z / n }
          const need = Math.min(n * 25, 14) - (w.x * u.x + w.y * u.y + w.z * u.z)
          if (need > 0) {
            const push = need * (HEFT[c.bone.replace(/Left|Right/, '')] ?? 1)
            const stop = apply(stiff, world(u.x * push, u.y * push, u.z * push))
            // The muscle must not go on pushing against the stop.
            const g = turn(u, qp)
            const wrong = Math.min(0, twist.x * g.x + twist.y * g.y + twist.z * g.z)
            twist.x += stop.x - g.x * wrong
            twist.y += stop.y - g.y * wrong
            twist.z += stop.z - g.z * wrong
          }
        }
      }
      // What turns one part turns the other just as hard the opposite way.
      c.body.applyTorqueImpulse(twist, true)
      p.body.applyTorqueImpulse({ x: -twist.x, y: -twist.y, z: -twist.z }, true)
    }
  }

  /** Water holds up, slows, carries and rolls every part it touches. */
  private soak(dt: number) {
    // The falling lip drives everything down before it lets go.
    const plunge = 1.2 * Math.exp(-((this.time / 0.9) ** 4))
    // Foam is half air and holds nobody up; later he swims for the light.
    const lift = lerp(0.6, 1.3, smoothstep(0.9, 1.6, this.time))
    for (const p of this.pieces) {
      let wet = 0
      for (const f of p.floats) wet += this.push(p.body, f, lift, plunge, dt) / p.floats.length
      if (wet > 0.35 && p.wet <= 0.35) {
        const at = p.body.translation()
        const v = p.body.linvel()
        const m = turn(p.mid, p.body.rotation())
        const speed = Math.hypot(v.x * 0.5, v.y, v.z * 0.5)
        if (v.y < -0.8 && this.splashes.length < 40) this.splashes.push({ x: at.x + m.x, y: at.y + m.y, z: at.z + m.z, speed, size: p.radius })
      }
      p.wet = wet
    }
    const board = this.plank!
    for (const f of this.hull) this.push(board, f, 1, plunge, dt)
  }

  /** What the sea is doing at a point of a body. Looked up once a step: it is the slow part, and it hardly changes in one. */
  private feel(body: RAPIER.RigidBody, f: Float) {
    const { sea, water } = this
    const at = body.translation()
    const r = turn(f.point, body.rotation())
    const x = at.x + r.x
    const z = at.z + r.z
    f.top = sea.height(x, z)
    if (f.top < at.y + r.y - f.radius) return
    sea.velocity(x, z, water)
    f.x = water.x
    f.y = water.y
    f.z = water.z
    f.churn = sea.turbulence(x, z) * 3.4
  }

  /** The water's push on one point of a body. Returns how deep in it the point is: 0 dry, 1 covered. */
  private push(body: RAPIER.RigidBody, f: Float, lift: number, plunge: number, dt: number) {
    const at = body.translation()
    const r = turn(f.point, body.rotation())
    const x = at.x + r.x
    const y = at.y + r.y
    const z = at.z + r.z
    const under = f.top - y
    const wet = clamp(under / (2 * f.radius) + 0.5, 0, 1)
    if (wet === 0) return 0
    const calm = Math.exp(-Math.max(under, 0) / 2.5)
    // White water is full of eddies: some about as big as he is, which roll him, and smaller ones that pull his limbs apart.
    const churn = f.churn * calm
    const t = this.time * 5
    const v = body.velocityAtPoint({ x, y, z })
    const ux = f.x * calm + churn * (Math.sin(z * 2.1 + t) + 0.45 * Math.sin(y * 6.3 - t * 1.7 + z * 4.1)) - v.x
    const uy = f.y * calm + churn * (Math.sin(x * 1.9 - t * 1.3 + 2) + 0.45 * Math.sin(z * 5.7 + t * 2.1) - plunge) - v.y
    const uz = f.z * calm + churn * (0.6 * Math.sin(y * 2.3 + t * 0.8 + 4) + 0.4 * Math.sin(x * 6.1 + t * 1.9 + 1)) - v.z
    const k = 0.5 * WATER * 1.1 * f.area * (0.4 + Math.hypot(ux, uy, uz)) * wet
    const held = (k * dt) / (1 + (k * dt) / f.mass) // never more in one step than would stop it dead
    body.applyImpulseAtPoint({ x: held * ux, y: held * uy + WATER * G * f.volume * lift * wet * dt, z: held * uz }, { x, y, z }, true)
    return wet
  }

  /** Whatever still slipped past its stop is set back, along with all that hangs from it. */
  private settle() {
    for (const c of this.pieces) {
      if (!c.up) continue
      const qp = c.up.body.rotation()
      const now = toVector(mul(conj(qp), c.body.rotation()))
      const free = within(c, now)
      if (!free) continue
      const over = Math.hypot(free.x - now.x, free.y - now.y, free.z - now.z)
      if (over < 0.12) continue
      const k = 0.12 / over
      const to = mul(qp, fromVector({ x: lerp(free.x, now.x, k), y: lerp(free.y, now.y, k), z: lerp(free.z, now.z, k) }))
      const by = mul(to, conj(c.body.rotation()))
      const o = c.body.translation()
      for (const b of c.beyond) {
        const r = turn(sub(b.translation(), o), by)
        b.setTranslation({ x: o.x + r.x, y: o.y + r.y, z: o.z + r.z }, true)
        b.setRotation(mul(by, b.rotation()), true)
      }
    }
  }

  /** Where things are, for whoever draws them. */
  get rider(): { at: Vec3; rot: Quat } {
    return this.where('Hips')
  }
  get board(): { at: Vec3; rot: Quat } {
    return { at: this.plank!.translation(), rot: this.plank!.rotation() }
  }
  where(bone: string): { at: Vec3; rot: Quat } {
    const { body } = this.pieces.find((p) => p.bone === bone)!
    return { at: body.translation(), rot: body.rotation() }
  }
  /** Every part of him, for drawing and for checking. */
  get parts(): readonly { bone: string; body: RAPIER.RigidBody; up: { bone: string; body: RAPIER.RigidBody } | undefined; joint: Vec3 }[] {
    return this.pieces
  }

  private clear() {
    for (const p of this.pieces) this.world.removeRigidBody(p.body)
    if (this.plank) this.world.removeRigidBody(this.plank)
    this.pieces = []
    this.plank = undefined
    this.splashes.length = 0
  }

  dispose() {
    this.world.free()
  }
}

/** The nearest angles this joint can really take, or undefined if it is within its range. */
export function within(p: Part, now: Vec3): Vec3 | undefined {
  if (p.bone.endsWith('ForeArm')) {
    const h = elbow(p.bone)
    const bent = now.x * h.x + now.y * h.y + now.z * h.z
    const a = clamp(bent, ELBOW.least, ELBOW.most)
    // Whatever is not bending is twist of the forearm, and there is only a little of that.
    const ox = now.x - h.x * bent
    const oy = now.y - h.y * bent
    const oz = now.z - h.z * bent
    const off = Math.hypot(ox, oy, oz)
    const k = off > 0.5 ? 0.5 / off : 1
    return a === bent && k === 1 ? undefined : { x: h.x * a + ox * k, y: h.y * a + oy * k, z: h.z * a + oz * k }
  }
  const c = { x: clamp(now.x, p.least.x, p.most.x), y: clamp(now.y, p.least.y, p.most.y), z: clamp(now.z, p.least.z, p.most.z) }
  return c.x === now.x && c.y === now.y && c.z === now.z ? undefined : c
}

// ---- 3x3 matrices, row by row ----
type Mat = number[]
const apply = (m: Mat, v: Vec3): Vec3 => ({ x: m[0] * v.x + m[1] * v.y + m[2] * v.z, y: m[3] * v.x + m[4] * v.y + m[5] * v.z, z: m[6] * v.x + m[7] * v.y + m[8] * v.z })
const times = (a: Mat, b: Mat): Mat => a.map((_, i) => a[i - (i % 3)] * b[i % 3] + a[i - (i % 3) + 1] * b[(i % 3) + 3] + a[i - (i % 3) + 2] * b[(i % 3) + 6])
const plus = (a: Mat, b: Mat, k = 1): Mat => a.map((n, i) => n + b[i] * k)
const flip = (m: Mat): Mat => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]
const skew = (r: Vec3): Mat => [0, -r.z, r.y, r.z, 0, -r.x, -r.y, r.x, 0]
function inverse(m: Mat): Mat {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = f * g - d * i
  const C = d * h - e * g
  const k = 1 / (a * A + b * B + c * C)
  return [A * k, (c * h - b * i) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, (c * d - a * f) * k, C * k, (b * g - a * h) * k, (a * e - b * d) * k]
}
/** How hard two parts joined at a point are to turn against each other: from relative spin to the twist that makes it. */
function hold(p: RAPIER.RigidBody, c: RAPIER.RigidBody, at: Vec3): Mat {
  const light = (b: RAPIER.RigidBody): Mat => {
    const e = b.effectiveWorldInvInertia().elements
    return [e[0], e[1], e[2], e[1], e[3], e[4], e[2], e[4], e[5]]
  }
  const ip = light(p)
  const ic = light(c)
  const rp = skew(sub(at, p.worldCom()))
  const rc = skew(sub(at, c.worldCom()))
  // A twist alone would pull the joint apart; the socket pulls back, which makes both parts harder to turn.
  const m = 1 / p.mass() + 1 / c.mass()
  const part = plus(times(rc, ic), times(rp, ip))
  const pin = plus(plus([m, 0, 0, 0, m, 0, 0, 0, m], times(times(rc, ic), rc), -1), times(times(rp, ip), rp), -1)
  return inverse(plus(plus(ic, ip), times(times(flip(part), inverse(pin)), part), -1))
}

/** A joint also carries whatever hangs beyond it, so its stop has to be that much firmer. */
const HEFT: Record<string, number> = { Arm: 2.4, UpLeg: 1.5, Foot: 2.6, Hand: 1.6 }

const HERE: Vec3 = { x: 0, y: 0, z: 0 }
function elbow(bone: string): Vec3 {
  const s = bone.startsWith('Left') ? 1 : -1
  return { x: ELBOW.axis.x, y: ELBOW.axis.y * s, z: ELBOW.axis.z * s }
}
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })

/** The rotation that takes straight up onto `d`. */
function yTo(d: Vec3, length: number): Quat {
  const y = d.y / length
  if (y < -0.9999) return { x: 1, y: 0, z: 0, w: 0 }
  const w = 1 + y
  const x = d.z / length
  const z = -d.x / length
  const n = Math.hypot(x, z, w)
  return { x: x / n, y: 0, z: z / n, w: w / n }
}
