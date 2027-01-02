import * as THREE from 'three'
import { clamp, damp, lerp, smoothstep } from '../core/math.ts'
import { ENDS, type Aim, type End, type Rider } from '../surf/Rider.ts'
import { deckAt } from '../surf/hull.ts'
import { CLIMB_TIME, type SurfPhysics } from '../surf/SurfPhysics.ts'
import { BARREL, DIVE, LAND, LOAD, PRESS, PRONE, PUSH, RIDE, SIT, SPRING, STAND, STRADDLE, hang, haul, runPose, shaka, strideAt, strokeArm, wadePose } from './poses.ts'
import { Rig, Springs, mix, type Pose, type V3 } from './rig.ts'

/** Seconds from his hands touching the deck to standing: as long as it takes real surfers. */
export const POP_TIME = 1.2
const SHAKA_TIME = 2.6
const PARTS = ['Hips', 'Spine', 'Spine2', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'RightUpLeg', 'RightLeg', 'RightFoot']

/**
 * What he is trying to do from moment to moment: paddle, pop up, lean into a turn, climb back on. He works out how he would like
 * to hold himself and tells his body, the Rider, which does what it can. Nothing here moves him directly.
 */
export class Moves {
  /** How he means to be holding himself just now. */
  pose: Pose = SIT
  /** Radians of paddling, for both arms together: half a turn is one hand in the water. */
  stroke = 0
  /** The same as seen by his shoulders: which one is down, -1 to 1. */
  rock = 0
  pace = 0 // 0 standing still, 1 walking
  run = 0 // 0 walking, 1 running
  gait = 0 // strides taken
  afloat = 1 // whether the board floats beside him or is carried

  private rig: Rig
  private build: { ankle: number; leg: number; chest: number } // how he differs from the body the poses were drawn for, in metres
  private springs = new Springs()
  private shakaUntil = 0
  private shakaFrom = -10
  private was: SurfPhysics['mode'] = 'sit'
  private lost = false
  private side: 1 | -1 = 1 // which side of the board he comes up on
  private from: Pose = SIT
  private back = 9 // seconds since he got hold of his board again
  private crouch = 0
  private rising = false // sitting up from lying down
  private settling = false // and the other way
  private up = 1 // how far through getting to his feet

  constructor(rig: Rig, build: { ankle: number; leg: number; chest: number }) {
    this.rig = rig
    this.build = build
  }

  /** Throw a shaka for a couple of seconds. */
  throwShaka(time: number, seconds = SHAKA_TIME) {
    if (time > this.shakaUntil) this.shakaFrom = time
    this.shakaUntil = time + seconds
  }
  quiet() {
    this.shakaUntil = 0
  }

  /** Decides, and tells his body. `eye` is whoever is watching, seen from the deck. */
  update(dt: number, surf: SurfPhysics, rider: Rider, time: number, eye: THREE.Vector3) {
    const { mode, modeTime } = surf
    this.afloat = lerp(this.afloat, smoothstep(0.32, 0.46, surf.bottom), damp(4, dt))
    this.pace = lerp(this.pace, mode === 'wade' ? smoothstep(0.1, 1, surf.speed) : 0, damp(6, dt))
    this.run = lerp(this.run, mode === 'wade' ? smoothstep(2, 3.4, surf.speed) : 0, damp(7, dt))
    if (mode === 'wade') this.gait += (surf.speed * dt) / strideAt(surf.speed)
    this.rock = lerp(this.rock, surf.paddling ? Math.sin(this.stroke - 0.5) : 0, damp(9, dt))
    if (mode === 'wipeout') {
      this.lost = true
      this.was = mode
      return
    }
    const { rig } = this
    if (this.lost && !rider.fresh) {
      // Whatever he does next starts from how the water left him.
      this.pose = this.from = this.unfitted(this.caught(rider))
      this.springs = new Springs()
      this.side = this.pose.hips[0] < 0 ? -1 : 1
      this.back = 0
    }
    this.lost = false
    this.back += dt

    let { target, ease } = this.want(dt, surf, rider, time, eye)
    if ((mode === 'sit' || mode === 'prone') && time - this.fending.at < 1) (target = this.withFend(target, time)), (ease = 18)
    if (mode !== this.was) {
      this.rising = this.was === 'prone'
      this.settling = this.was === 'sit'
    }
    if (mode === 'sit' && this.rising && modeTime < 0.55) target = mix(STRADDLE, target, smoothstep(0.2, 0.55, modeTime))
    // Down onto his hands first, then the legs swing round behind him.
    if (mode === 'prone' && this.settling && modeTime < 0.95) target = modeTime < 0.6 ? mix(STRADDLE, PUSH, smoothstep(0.25, 0.55, modeTime)) : mix(PUSH, target, smoothstep(0.6, 0.95, modeTime))
    this.was = mode
    if (rider.fresh) {
      this.springs = new Springs()
      this.pose = target
      this.back = 9
    } else this.pose = this.springs.step(this.pose, target, Math.min(dt, 0.1), ease)

    rig.ground = mode === 'wade' || (mode === 'climb' && modeTime < CLIMB_TIME * 0.6) ? undefined : deckAt
    rig.solve(this.fitted(this.pose))
    const aim = this.aim(surf)
    if (rider.fresh) rider.place(aim)
    else rider.mean(aim, dt)
  }

  /** The body as it is, seen from the deck. */
  private caught(rider: Rider) {
    const { deck } = rider
    const back = new THREE.Quaternion(deck.rot.x, deck.rot.y, deck.rot.z, deck.rot.w).invert()
    const hips = new THREE.Vector3().copy(rider.hips.at as THREE.Vector3).sub(deck.at as THREE.Vector3).applyQuaternion(back)
    return this.rig.read(hips, (b) => {
      const { x, y, z, w } = rider.where(b).rot
      return new THREE.Quaternion(x, y, z, w).premultiply(back)
    })
  }

  /** The solved pose, as orders for the body. */
  private aim(surf: SurfPhysics): Aim {
    const { rig } = this
    const { mode } = surf
    const flat = (q: THREE.Quaternion) => ({ x: q.x, y: q.y, z: q.z, w: q.w })
    const at = (b: string) => ({ x: rig.position(b).x, y: rig.position(b).y, z: rig.position(b).z })
    const turns: Aim['turns'] = {}
    for (const b of PARTS) turns[b] = flat(b === 'LeftForeArm' ? rig.plain.Left : b === 'RightForeArm' ? rig.plain.Right : rig.rotation(b))
    const upright = clamp(this.pose.hipUp[1] / Math.hypot(...this.pose.hipUp), 0, 1)
    const planted = {} as Aim['planted']
    for (const e of ENDS) {
      const p = rig.position(e)
      const foot = e.endsWith('Foot')
      if (mode === 'wade') {
        const up = p.y + Math.max(0, surf.bottom) - 0.085 - this.build.ankle
        planted[e] = foot ? lerp(0.45, 1, smoothstep(0.05, 0.015, up)) : 0 // even running, the next foot is never far off the ground
        continue
      }
      const on = foot ? rig.position(e.replace('Foot', 'ToeBase')) : p // the ball of his foot, or his palm
      const deck = deckAt(on.x, on.z)
      const clear = deck ? on.y - deck.top - (foot ? rig.restPosition('LeftToeBase').y : 0.035) : 1
      // Lying down, his feet only rest there; coming up, he is on his toes until each foot is flat.
      planted[e] = smoothstep(foot ? 0.12 : 0.07, 0.02, clear) * (foot ? (mode === 'stand' || mode === 'done' ? 1 : 0) : 1)
    }
    return {
      hips: at('Hips'), chest: at('Spine2'), turns, ends: Object.fromEntries(ENDS.map((e: End) => [e, at(e)])) as Aim['ends'], planted,
      lying: mode === 'wade' ? 0 : smoothstep(0.75, 0.35, upright) * (mode === 'stand' ? smoothstep(0.52, 0.3, this.pose.hips[1]) : 1),
      effort: lerp(0.35, 1, smoothstep(0, 0.8, this.back)), brace: mode === 'stand' ? this.landing : 0,
    }
  }

  private want(dt: number, surf: SurfPhysics, rider: Rider, time: number, eye: THREE.Vector3): { target: Pose; ease: number } {
    const { mode, modeTime } = surf
    if (mode === 'stand' || mode === 'done') {
      // Each part of getting up waits for the last: he cannot step through until his arms have lifted him.
      if (this.was !== 'stand' && this.was !== 'done') this.up = 0
      this.up += (dt / POP_TIME) * clamp(1.6 - rider.behind, 0.3, 1)
      const pop = mode === 'stand' && !rider.fresh ? this.up : 1
      let target = this.ride(dt, surf, rider, time)
      let ease = 11
      if (pop < 1) {
        const low = lean(LAND, rider.weight, 0.9)
        // His legs are heavy and take a moment to come through, so he starts them before his arms are done.
        target = pop < 0.1 ? mix(PRONE, LOAD, smoothstep(0, 0.08, pop))
          : pop < 0.36 ? mix(LOAD, PRESS, smoothstep(0.09, 0.32, pop))
          : pop < 0.5 ? mix(PRESS, SPRING, smoothstep(0.34, 0.48, pop))
          : pop < 0.66 ? mix(SPRING, low, smoothstep(0.5, 0.62, pop))
          : mix(low, target, smoothstep(0.7, 1, pop))
        ease = 40
      }
      if (mode === 'done') {
        // Ride over: stand up tall and soak it in.
        const up = smoothstep(0, 0.9, modeTime)
        const tall: Pose = { ...target, hips: [target.hips[0] * 0.4, 0.93, target.hips[2]] as V3, chestUp: [0, 1, -0.04], hipUp: [0, 1, 0],
          handR: { ...STAND.handR, pos: [target.hips[0] * 0.4 - 0.12, 0.93, -0.36], elbow: [-0.4, -0.2, -1] } }
        target = mix(target, lean(tall, rider.weight, 0.9), up)
        ease = 7
      }
      return { target: this.standingShaka(target, time, eye, mode === 'done' ? smoothstep(0, 0.9, modeTime) : 0), ease }
    }
    if (mode === 'prone') return { target: surf.dive > 0 ? DIVE : this.paddle(dt, surf, time), ease: surf.dive > 0 ? 11 : modeTime < 0.7 ? 9 : 24 }
    if (mode === 'wade') return { target: this.walk(surf, time), ease: this.back < 1.4 ? 5 : modeTime < 0.8 ? 8 : 26 }
    if (mode === 'climb') {
      const t = modeTime / CLIMB_TIME
      const kick = Math.sin(modeTime * 13)
      const { side } = this
      const low: Pose = { ...PUSH, hips: [0, 0.34, -0.34] }
      const target = t < 0.3 ? mix(this.from, hang(side, kick), smoothstep(0, 0.28, t))
        : t < 0.62 ? mix(hang(side, kick), haul(side, kick), smoothstep(0.34, 0.6, t))
        : t < 0.85 ? mix(haul(side, kick * 0.5), low, smoothstep(0.64, 0.84, t))
        : mix(low, STRADDLE, smoothstep(0.85, 1, t))
      return { target, ease: 16 }
    }
    const sway = Math.sin(time * 1.6) * 0.02
    if (surf.spinning) this.stroke += dt * 9
    const kick = surf.spinning ? Math.sin(this.stroke) * 0.16 : 0 // legs egg-beating to swing the board
    const sit: Pose = {
      ...SIT, footL: { ...SIT.footL, pos: [0.39, -0.32, 0.08 + kick] }, footR: { ...SIT.footR, pos: [-0.39, -0.32, 0.08 - kick] },
      chestUp: [sway, 1, 0.1 + Math.sin(time * 1.1) * 0.02], look: [Math.sin(time * 0.35) * 0.45, 0, 1],
    }
    return { target: this.withShaka(sit, time, eye, 'R', [-0.34, 0.86, 0.12]), ease: 7 }
  }

  /** Riding: crouched over his feet, eyes and shoulders leading each turn. Which way he leans is up to the forces on him. */
  private ride(dt: number, surf: SurfPhysics, rider: Rider, time: number): Pose {
    const s = surf.turn // +1 turning to his left (heels), -1 to his right (toes)
    const heel = Math.max(0, s)
    const toe = Math.max(0, -s)
    const fast = smoothstep(5, 9, surf.speed)
    // He gets low for speed, for a hard turn, and under the lip.
    // Going up his knees come up under him. Coming down he reaches for the water, so that he has legs to land on, and sinks into them.
    const { aloft } = surf
    this.flying = lerp(this.flying, aloft ? 1 : 0, damp(aloft ? 9 : 5, dt))
    this.landing = aloft ? 1 : this.landing * (1 - damp(3.2, dt))
    this.crouch = lerp(this.crouch, clamp((surf.inBarrel ? 0.9 : 0) + fast * 0.25 + Math.abs(s) * 0.35 + (aloft ? 0.75 * smoothstep(-2.2, 1.5, surf.vy) - 0.5 * smoothstep(-1, -3, surf.vy) : 0.55 * smoothstep(0, 0.5, 1 - this.landing) * this.landing), 0, 1), damp(aloft || this.landing > 0.3 ? 11 : 6, dt))
    const p = mix(RIDE, BARREL, this.crouch)
    const drift = Math.sin(time * 1.1) * 0.6 + Math.sin(time * 1.9 + 1) * 0.4 // weight creeping between the feet
    const to = (a: V3, x: number, y: number, z = 0): V3 => [a[0] + x, a[1] + y, a[2] + z]
    const f = Math.max(this.flying, this.landing) // arms out for balance, until he has it
    const still: Pose = {
      ...p,
      hips: to(p.hips, s * 0.03, 0, drift * 0.02 + surf.trim * 0.14), hipFront: to(p.hipFront, heel * 0.25, 0, s * 0.35),
      chestUp: to(p.chestUp, heel * 0.12 + toe * 0.5, 0, 0), // on his toes he drives with his knees and keeps his chest open
      chestFront: to(p.chestFront, heel * 0.6 - toe * 0.1, -toe * 0.2, s * 0.35),
      // Eyes go first; the body follows them round the turn.
      look: to(p.look, s * 0.8, -0.04 - toe * 0.1),
      handL: { ...p.handL, pos: to(p.handL.pos, heel * 0.34 - toe * 0.16, heel * 0.08 - toe * 0.12 + f * 0.2, -Math.abs(s) * 0.08 + f * 0.1) },
      handR: { ...p.handR, pos: to(p.handR.pos, s * 0.1 - toe * 0.1, heel * 0.1 - toe * 0.26 + f * 0.16, toe * 0.16 - f * 0.12) },
    }
    return lean(still, rider.weight, 0.9)
  }

  private flying = 0
  private landing = 0

  private walk(surf: SurfPhysics, time: number): Pose {
    const bed = -Math.max(0, surf.bottom)
    const walk = wadePose(bed, this.gait + 0.5, this.pace, this.afloat, time)
    return this.run < 0.01 ? walk : mix(walk, runPose(bed, this.gait), this.run)
  }

  private paddle(dt: number, surf: SurfPhysics, time: number): Pose {
    if (!surf.paddling || surf.caught) return { ...LOAD, chestFront: PRONE.chestFront, chestUp: PRONE.chestUp }
    // With a wave on its way he digs: quicker, and lower over the board.
    const w = surf.wave
    this.dig = lerp(this.dig, surf.facing > 0.3 && !!w && w.ahead < 13 && w.ahead > -2 ? 1 : 0, damp(4, dt))
    const { dig, stroke } = this
    this.stroke += dt * (3.5 + 2 * surf.arms + 2.2 * dig * smoothstep(0, 0.2, surf.arms))
    const turn = stroke / (Math.PI * 2)
    // He rolls onto the arm that is pulling, shoulders more than hips, and his head stays level.
    const roll = Math.sin(stroke - 0.5) * -(0.27 + 0.06 * dig)
    const kick = Math.sin(stroke * 1 + 0.6)
    const legs = (s: 1 | -1) => { const f = s > 0 ? PRONE.footL : PRONE.footR; return { ...f, pos: [f.pos[0] + roll * 0.05, f.pos[1] + 0.02 + s * kick * 0.028, f.pos[2]] as V3 } }
    return {
      ...PRONE, handL: strokeArm(1, turn), handR: strokeArm(-1, turn + 0.5), footL: legs(1), footR: legs(-1),
      hipFront: [roll * 0.4, -1, 0.05], chestFront: [roll, -1, 0.62 - 0.16 * dig], chestUp: [0, 0.6 - 0.14 * dig, 1],
      look: [roll * 0.12 + Math.sin(time * 0.5) * 0.05 * (1 - dig), 0.05 + Math.sin(time * 0.8) * 0.02, 1],
    }
  }
  private dig = 0

  /** Both hands out to one side, hard, at whatever is there. */
  fend(time: number, x: number, z: number) {
    const d = Math.hypot(x, z) || 1
    this.fending = { at: time, x: x / d, z: z / d }
  }
  private fending = { at: -9, x: 1, z: 0 }
  private withFend(p: Pose, time: number): Pose {
    const { at, x, z } = this.fending
    const t = time - at
    const amount = smoothstep(0, 0.14, t) * (1 - smoothstep(0.45, 0.95, t))
    if (amount <= 0) return p
    const low = p.chestUp[2] > 0.8 // lying down
    const up = low ? 0.2 : 0.34
    const from: V3 = [0.12 * x, 0, (low ? 0.15 : 0) + 0.1 * z]
    const reach = low ? 0.62 : 0.66
    const palm = (s: number) => ({
      pos: [from[0] + x * reach + z * 0.09 * s, up, from[2] + z * reach - x * 0.09 * s] as V3, elbow: [s * 0.6, 0.5, -0.4] as V3,
      fingers: [x * 0.5, 0.8, z * 0.5] as V3, palm: [x, -0.1, z] as V3, curl: p.handL.curl,
    })
    // The hand on that side, and the other as well if it can get there.
    const both = Math.abs(x) < 0.75
    return mix(p, {
      ...p, handL: x > 0 || both ? palm(1) : p.handL, handR: x <= 0 || both ? palm(-1) : p.handR,
      look: [x, -0.1, z], chestFront: [p.chestFront[0] + x * 0.35, p.chestFront[1], p.chestFront[2] + z * 0.2],
    }, amount)
  }

  withShaka(p: Pose, time: number, eye: THREE.Vector3, hand: 'L' | 'R', at: V3) {
    const amount = smoothstep(0, 0.28, time - this.shakaFrom) * smoothstep(0, 0.35, this.shakaUntil - time)
    if (amount <= 0) return p
    const to = eye.clone().sub(new THREE.Vector3(...at)).normalize()
    const thrown = shaka(p, hand, at, [to.x, to.y, to.z], amount, time)
    return { ...thrown, look: mix(p.look, [to.x, to.y, to.z] as V3, amount * 0.85) }
  }

  /** On his feet: open the chest towards the viewer and hold the hand out beside his face, never across it. */
  private standingShaka(p: Pose, time: number, eye: THREE.Vector3, tall: number) {
    if (time > this.shakaUntil) return p
    const chest = Math.atan2(p.chestFront[0], p.chestFront[2])
    const off = Math.atan2(eye.x, eye.z) - chest
    const turn = chest + clamp(Math.atan2(Math.sin(off), Math.cos(off)), -0.95, 0.95)
    const amount = smoothstep(0, 0.35, time - this.shakaFrom) * smoothstep(0, 0.35, this.shakaUntil - time)
    const f: V3 = [Math.sin(turn), 0.02, Math.cos(turn)]
    const y = p.hips[1] + 0.47
    const at: V3 = [p.hips[0] + f[2] * 0.4 + f[0] * 0.22, y, p.hips[2] - f[0] * 0.4 + f[2] * 0.22]
    // Stood tall, his other arm just hangs at his side, wherever he has turned to.
    const loose: Pose['handR'] = {
      ...STAND.handR, pos: [p.hips[0] - f[2] * 0.31 + f[0] * 0.05, 0.86, p.hips[2] + f[0] * 0.31 + f[2] * 0.05],
      elbow: [-f[2] * 0.6 - f[0], 0, f[0] * 0.6 - f[2]], fingers: [f[0] * 0.2, -1, f[2] * 0.2], palm: [f[2], 0, -f[0]],
    }
    return this.withShaka({ ...p, chestFront: mix(p.chestFront, f, amount), handR: mix(p.handR, loose, amount * tall) }, time, eye, 'L', at)
  }

  /** The poses were drawn for one body. Longer legs stand taller and reach further back, a deeper chest lies higher, a thicker foot keeps its sole on the deck. */
  fitted(p: Pose, sign = 1): Pose {
    const { leg, ankle, chest } = this.build
    const upright = clamp(p.hipUp[1], 0, 1)
    const flat = clamp(-p.hipFront[1], 0, 1)
    const foot = (f: Pose['footL']): Pose['footL'] => {
      const n = (sign * ankle) / Math.hypot(...f.sole)
      return { ...f, pos: [f.pos[0] + f.sole[0] * n, f.pos[1] + f.sole[1] * n, f.pos[2] + f.sole[2] * n - sign * flat * leg * 1.05] }
    }
    const rise = upright * (ankle + leg * clamp(p.hips[1] / 1.05, 0, 1)) + flat * chest
    return { ...p, hips: [p.hips[0], p.hips[1] + sign * rise, p.hips[2]], footL: foot(p.footL), footR: foot(p.footR) }
  }
  private unfitted = (p: Pose) => this.fitted(p, -1)
}

const NORMAL = new THREE.Vector3(0, 1, 0)
const PIVOT = new THREE.Vector3(0.07, 0.08, -0.03) // between his feet

/** Tips a whole pose over about the feet, so that the push of the board goes up through him and not past him. */
function lean(p: Pose, weight: { x: number; y: number; z: number }, share: number): Pose {
  const to = new THREE.Vector3(clamp(weight.x, -0.6, 0.6), Math.max(weight.y, 0.5), clamp(weight.z, -0.45, 0.45)).normalize()
  const q = new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(NORMAL, to), share)
  const v = new THREE.Vector3()
  const way = (a: V3): V3 => v.set(...a).applyQuaternion(q).toArray() as V3
  const at = (a: V3): V3 => v.set(...a).sub(PIVOT).applyQuaternion(q).add(PIVOT).toArray() as V3
  const hand = (h: Pose['handL']) => ({ ...h, pos: at(h.pos), elbow: way(h.elbow), fingers: way(h.fingers), palm: way(h.palm) })
  return { ...p, hips: at(p.hips), hipFront: way(p.hipFront), hipUp: way(p.hipUp), chestFront: way(p.chestFront), chestUp: way(p.chestUp), handL: hand(p.handL), handR: hand(p.handR) }
}
