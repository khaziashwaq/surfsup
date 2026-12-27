import * as THREE from 'three'
import { Rig, Springs, mix, type Pose, type V3 } from './rig'
import { BARREL, DIVE, PRONE, PUSH, RIDE, SIT, STAND, TUCK, shaka, wadePose } from './poses'
import { Hair, type Ball } from './hair'
import { Leash, makeBoard } from './board'
import { shared } from '../world/light'
import { clamp, damp, lerp, smoothstep } from '../core/math'
import type { SurfPhysics } from '../surf/SurfPhysics'
import type { Tumble } from '../surf/Tumble'

export type SurferData = {
  eyes: V3[]
  eyeRadius: number
  head: V3
  top: number
  roots: V3[]
  rootNormals: V3[]
}

const POP_TIME = 0.62
const SHAKA_TIME = 2.6
const BREEZE = new THREE.Vector3(1.1, 0.1, -2.6) // light offshore wind
const ASHORE = new THREE.Vector3(-1.3, 0.1, 1.1) // on the sand it comes round the side of the face

const UP = new THREE.Vector3(0, 1, 0)
const LEVEL = new THREE.Quaternion()
const SPOT = new THREE.Vector3()
const TURN = new THREE.Quaternion()

export class Surfer {
  readonly root = new THREE.Group() // on the water, aligned to the board
  readonly board = makeBoard()
  private figure: THREE.Group
  private rig: Rig
  private hair: Hair
  private head: THREE.Object3D
  private balls: { bone: string; at: THREE.Vector3; ball: Ball }[] = []
  private morphs: THREE.Mesh[] = []
  private bones: Record<string, THREE.Object3D> = {}
  private skin: THREE.MeshPhysicalMaterial
  private shorts: THREE.MeshStandardMaterial
  private leash = new Leash()
  private springs = new Springs()
  private wasLoose = false
  private posed = false
  private lastY = 0
  private lastDive = 0
  private dip = 0
  private shaded: THREE.MeshStandardMaterial[] = [] // teeth, eyes and lashes: tucked away from most of the sky
  private lift = 0
  private load = 0 // how hard the wave is pushing up through his legs
  private pose: Pose = SIT
  private stroke = 0
  /** Counts every hand put into the water. */
  get strokes() {
    return Math.floor(this.stroke / Math.PI)
  }
  private afoot = 0 // 1 when he is walking, 0 on the board
  private afloat = 1 // whether the board floats beside him or is carried
  private pace = 0
  private sunk = 0
  private bank = 0
  private shakaUntil = 0
  private shakaFrom = -10
  private wet = 0.35
  private headWorld = new THREE.Matrix4()

  /** Sky light, for the parts that need it dimmed. */
  environment: THREE.Texture | null = null

  constructor(parent: THREE.Object3D, figure: THREE.Group, meta: SurferData, map: THREE.Texture, locks = 10) {
    this.figure = figure
    map.flipY = false
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    this.skin = skinMaterial(map)
    const shorts = this.shorts = new THREE.MeshStandardMaterial({ map: print(), bumpMap: folds(), bumpScale: 2.2, roughness: 0.82, side: THREE.DoubleSide })
    const teeth = new THREE.MeshBasicMaterial({ color: '#b3a890' }) // lit by nothing in there; a flat warm ivory reads best
    const lashes = new THREE.MeshStandardMaterial({ color: '#2a1a0f', roughness: 0.7, side: THREE.DoubleSide, envMapIntensity: 0.5 })
    figure.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o
      const m = o as THREE.SkinnedMesh
      if (!m.isSkinnedMesh) return
      m.material = { body: this.skin, shorts, teeth, lashes }[m.name]!
      m.castShadow = m.name === 'body' || m.name === 'shorts'
      m.receiveShadow = true
      if (m.name === 'shorts') drawcord(m, this.bones)
      m.frustumCulled = false
      if (m.morphTargetInfluences) this.morphs.push(m)
    })
    this.shaded.push(lashes)
    this.rig = new Rig(figure)
    this.head = this.bones.Head
    const headRest = new THREE.Vector3(...meta.head)

    const eyeTex = iris()
    for (const e of meta.eyes) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(meta.eyeRadius, 28, 20),
        new THREE.MeshPhysicalMaterial({ map: eyeTex, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 0.22 }),
      )
      this.shaded.push(eye.material)
      eye.position.set(...e).sub(headRest)
      eye.rotation.y = -Math.PI / 2
      this.head.add(eye)
    }

    this.hair = new Hair(meta.roots, meta.rootNormals, headRest, meta.eyes[0][1], shared, locks)
    const ball = (bone: string, x: number, y: number, z: number, r: number) =>
      this.balls.push({ bone, at: new THREE.Vector3(x, y, z), ball: { c: new THREE.Vector3(), r } })
    const eyeUp = meta.eyes[0][1] - meta.head[1]
    ball('Head', 0, eyeUp + 0.028, 0.012, 0.094)
    ball('Head', 0, eyeUp + 0.0, 0.035, 0.078)
    ball('Head', 0, eyeUp - 0.055, 0.045, 0.058)
    ball('Neck', 0, 0.04, 0.0, 0.06)
    ball('Neck', 0, -0.03, 0.005, 0.08)
    ball('Spine2', 0, 0.02, 0.01, 0.135)
    ball('LeftArm', 0, 0.0, 0, 0.066)
    ball('RightArm', 0, 0.0, 0, 0.066)
    ball('LeftShoulder', 0.05, -0.02, -0.005, 0.068)
    ball('RightShoulder', -0.05, -0.02, -0.005, 0.068)

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.043, 0.05, 20, 1, true), new THREE.MeshStandardMaterial({ color: '#16191b', roughness: 0.8, side: THREE.DoubleSide }))
    cuff.position.copy(this.rig.restPosition('RightFoot')).sub(this.rig.restPosition('RightLeg')).add(new THREE.Vector3(0, 0.062, -0.012))
    cuff.castShadow = true
    this.bones.RightLeg.add(cuff)

    this.root.add(figure, this.board)
    parent.add(this.root, this.hair.mesh, this.leash.mesh)
  }

  /** Throw a shaka for a couple of seconds. */
  throwShaka(time: number, seconds = SHAKA_TIME) {
    if (time > this.shakaUntil) this.shakaFrom = time
    this.shakaUntil = time + seconds
  }

  private withShaka(p: Pose, time: number, eye: THREE.Vector3, hand: 'L' | 'R', at: V3) {
    const amount = smoothstep(0, 0.28, time - this.shakaFrom) * smoothstep(0, 0.35, this.shakaUntil - time)
    if (amount <= 0) return p
    const local = this.root.worldToLocal(eye.clone())
    const to = local.sub(new THREE.Vector3(...at)).normalize()
    const thrown = shaka(p, hand, at, [to.x, to.y, to.z], amount, time)
    return { ...thrown, look: mix(p.look, [to.x, to.y, to.z] as V3, amount * 0.85) }
  }

  /** On his feet: open the chest towards the viewer and hold the hand out beside his face, never across it. */
  private standingShaka(p: Pose, time: number, eye: THREE.Vector3, tall: number) {
    if (time > this.shakaUntil) return p
    const local = this.root.worldToLocal(eye.clone())
    const chest = Math.atan2(p.chestFront[0], p.chestFront[2])
    const off = Math.atan2(local.x, local.z) - chest
    const turn = chest + clamp(Math.atan2(Math.sin(off), Math.cos(off)), -0.95, 0.95)
    const amount = smoothstep(0, 0.35, time - this.shakaFrom) * smoothstep(0, 0.35, this.shakaUntil - time)
    const f: V3 = [Math.sin(turn), 0.02, Math.cos(turn)]
    const y = p.hips[1] + 0.47
    const at: V3 = [p.hips[0] + f[2] * 0.4 + f[0] * 0.22, y, p.hips[2] - f[0] * 0.4 + f[2] * 0.22]
    // Stood tall, his other arm just hangs at his side, wherever he has turned to.
    const hang: Pose['handR'] = {
      ...STAND.handR, pos: [p.hips[0] - f[2] * 0.31 + f[0] * 0.05, 0.86, p.hips[2] + f[0] * 0.31 + f[2] * 0.05],
      elbow: [-f[2] * 0.6 - f[0], 0, f[0] * 0.6 - f[2]], fingers: [f[0] * 0.2, -1, f[2] * 0.2], palm: [f[2], 0, -f[0]],
    }
    return this.withShaka({ ...p, chestFront: mix(p.chestFront, f, amount), handR: mix(p.handR, hang, amount * tall) }, time, eye, 'L', at)
  }

  /** Title screen: stood on the sand by his board. */
  stand(dt: number, time: number, at: THREE.Vector3, facing: number, eye: THREE.Vector3) {
    this.root.position.copy(at)
    this.root.rotation.set(0, facing, 0)
    this.root.updateMatrixWorld()
    this.figure.position.set(0, 0, 0)
    this.figure.rotation.set(0, 0, 0)
    // Board stood on its tail, deck forward, held by the near rail.
    this.board.position.set(-0.64, 1.17, -0.1)
    this.board.rotation.set(-Math.PI / 2 + 0.05, Math.PI, 0.05, 'YXZ')
    this.posed = true
    const breath = Math.sin(time * 1.5)
    const shift = Math.sin(time * 0.45)
    let p: Pose = {
      ...STAND,
      // Weight on the leg by the board, the other one loose.
      hips: [-0.015 + shift * 0.008, 1.052 + breath * 0.002, 0.01], hipUp: [-0.07, 1, 0], hipFront: [0.16, 0, 1],
      chestFront: [0.04, 0.05, 1], chestUp: [0.05 - shift * 0.015, 1, -0.05 - breath * 0.01],
      look: [-0.15 + Math.sin(time * 0.31) * 0.35, 0.04, 1],
      // Right hand hooked over the near rail.
      handR: { ...STAND.handR, pos: [-0.315, 1.13, 0.0], elbow: [-0.35, -1, -0.1], fingers: [-0.45, 0.25, -1], palm: [-1, 0, 0.35], curl: [0.35, 0.3, 0.32, 0.36, 0.4] },
      handL: { ...STAND.handL, pos: [0.27, 0.86, 0.06] },
      footL: { ...STAND.footL, pos: [0.15, 0.085, 0.13], knee: [0.3, 0, 1] }, footR: { ...STAND.footR, pos: [-0.085, 0.085, -0.02], knee: [-0.1, 0, 1] },
    }
    if (time % 9 > 2.2 && time % 9 < 2.3) this.throwShaka(time, 3)
    p = this.withShaka(p, time, eye, 'L', [0.36, 1.4, 0.3])
    this.pose = p
    this.wet = 0.45 // straight out of the water
    this.leash.mesh.visible = false
    this.finish(dt, time, new THREE.Vector3(), 0, ASHORE)
  }

  update(dt: number, surf: SurfPhysics, loose: Tumble, time: number, eye: THREE.Vector3) {
    const { mode, modeTime } = surf
    const tumbling = mode === 'wipeout'
    const prone = mode === 'prone'
    const standing = mode === 'stand' || mode === 'done'
    const wading = mode === 'wade'
    this.afoot = lerp(this.afoot, wading ? 1 : 0, damp(5, dt))
    this.afloat = lerp(this.afloat, smoothstep(0.32, 0.46, surf.bottom), damp(4, dt))
    this.pace = lerp(this.pace, wading ? smoothstep(0.1, 1, surf.speed) : 0, damp(6, dt))
    if (this.posed) {
      // Straight from the beach into the water.
      for (const o of [this.figure, this.board]) o.position.setScalar(0), o.quaternion.identity()
      this.posed = false
      this.shakaUntil = 0
    }

    this.sunk = tumbling ? smoothstep(0, 0.4, surf.sea.height(loose.rider.at.x, loose.rider.at.z) - loose.rider.at.y - 0.4) : smoothstep(0.2, 0.6, surf.under)
    if (tumbling) this.follow(loose)
    else {
      // Lie the board on the water, facing where it is heading.
      const e = 0.55
      const h = (x: number, z: number) => surf.sea.height(surf.x + x, surf.z + z)
      const normal = new THREE.Vector3(h(-e, 0) - h(e, 0), 2 * e, h(0, -e) - h(0, e)).normalize().lerp(UP, this.afoot).normalize()
      const forward = new THREE.Vector3(Math.sin(surf.heading), 0, Math.cos(surf.heading))
      const left = new THREE.Vector3().crossVectors(normal, forward).normalize()
      forward.crossVectors(left, normal)
      const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, normal, forward))
      this.bank = lerp(this.bank, standing ? surf.turn * -0.5 : 0, damp(7, dt))
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.bank))
      // Nose up at speed or sitting; nose down going under in a duck dive, then up again.
      this.dip = lerp(this.dip, clamp((this.lastDive - surf.dive) / Math.max(dt, 0.008), -1.5, 1.5), damp(6, dt))
      this.lastDive = surf.dive
      const pitch = standing ? -0.07 + 0.07 * surf.trim : prone ? -0.03 - 0.4 * this.dip : wading ? 0 : -0.15 + 0.02 * Math.sin(time * 1.3)
      q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch))
      const bob = mode === 'sit' || prone ? Math.sin(time * 1.6) * 0.012 : 0
      if (this.wasLoose) {
        // Back on the board: keep rider and board where the water left them, then draw them together.
        const parts = [this.figure, this.board]
        const held = parts.map((o) => o.matrixWorld.clone())
        this.root.quaternion.copy(q)
        this.root.position.set(surf.x, surf.y, surf.z)
        this.root.updateMatrixWorld()
        const inv = this.root.matrixWorld.clone().invert()
        parts.forEach((o, i) => held[i].premultiply(inv).decompose(o.position, o.quaternion, new THREE.Vector3()))
      }
      this.root.quaternion.slerp(q, damp(13, dt))
      this.root.position.set(surf.x, surf.y - (standing || wading ? 0.02 : mode === 'sit' ? 0.015 : 0.035) + bob, surf.z)
      const ease = damp(4.5, dt)
      this.figure.position.multiplyScalar(1 - ease)
      this.figure.quaternion.slerp(LEVEL, ease)
      if (wading) {
        // Under his arm, deck to his side; or flat on the water beside him.
        const step = Math.sin((surf.steps / 1.45) * Math.PI * 4) * 0.015 * this.pace
        SPOT.set(lerp(-0.285, -0.56, this.afloat), lerp(1.03 - Math.max(0, surf.bottom) + step, 0.02, this.afloat), lerp(0.12, 0.3, this.afloat))
        TURN.setFromEuler(new THREE.Euler(lerp(-0.07, -0.02, this.afloat), 0, lerp(1.5, 0.03 * Math.sin(time * 1.7), this.afloat)))
        this.board.position.lerp(SPOT, ease)
        this.board.quaternion.slerp(TURN, ease)
      } else {
        this.board.position.multiplyScalar(1 - ease)
        this.board.quaternion.slerp(LEVEL, ease)
      }
      this.root.updateMatrixWorld()
    }
    this.wasLoose = tumbling

    // Legs soak up the wave: he sinks as it pushes and stretches as it falls away.
    if (dt > 0) {
      const up = clamp((surf.y - this.lastY) / dt, -4, 4)
      const push = clamp((up - this.lift) / Math.max(dt, 0.008), -14, 14)
      this.lift = lerp(this.lift, up, 1 - Math.exp(-dt * 14))
      this.load = lerp(this.load, standing ? push : 0, 1 - Math.exp(-dt * 7))
    }
    this.lastY = surf.y

    let target: Pose
    let ease = 8
    if (standing) {
      const pop = mode === 'stand' ? modeTime / POP_TIME : 1
      target = this.ridePose(surf, time)
      if (pop < 1) {
        // Hands down, push, feet through, up: one continuous spring.
        target = pop < 0.28 ? mix(PRONE, PUSH, smoothstep(0, 0.28, pop))
          : pop < 0.62 ? mix(PUSH, TUCK, smoothstep(0.28, 0.62, pop))
          : mix(TUCK, target, smoothstep(0.62, 1, pop))
        ease = 40
      }
      if (mode === 'done') {
        // Ride over: stand up tall and soak it in.
        const up = smoothstep(0, 0.9, modeTime)
        const sway = Math.sin(time * 1.9) * 0.02
        target = mix(target, { ...target, hips: [target.hips[0] * 0.4, 0.95 + sway * 0.4, target.hips[2]], chestUp: [sway, 1, -0.04], hipUp: [0, 1, 0],
          handR: { ...STAND.handR, pos: [target.hips[0] * 0.4 - 0.12, 0.93, -0.36], elbow: [-0.4, -0.2, -1] } }, up)
        ease = 6
      }
      target = this.standingShaka(target, time, eye, mode === 'done' ? smoothstep(0, 0.9, modeTime) : 0)
    } else if (prone) {
      target = surf.dive > 0 ? DIVE : this.paddlePose(dt, surf, time)
      ease = surf.dive > 0 ? 9 : modeTime < 0.7 ? 7 : 16
    } else if (wading) {
      target = wadePose(-Math.max(0, surf.bottom), surf.steps, this.pace, this.afloat, time)
      ease = modeTime < 0.8 ? 6 : 14
    } else if (tumbling) {
      target = this.flail(modeTime, time)
    } else {
      const sway = Math.sin(time * 1.6) * 0.03
      if (surf.spinning) this.stroke += dt * 9
      const kick = surf.spinning ? Math.sin(this.stroke) * 0.16 : 0 // legs egg-beating to swing the board
      target = { ...SIT, footL: { ...SIT.footL, pos: [0.39, -0.32, 0.08 + kick] }, footR: { ...SIT.footR, pos: [-0.39, -0.32, 0.08 - kick] }, chestUp: [sway, 1, 0.1 + Math.sin(time * 1.1) * 0.02], look: [Math.sin(time * 0.35) * 0.45, 0, 1] }
      target = this.withShaka(target, time, eye, 'R', [-0.34, 0.86, 0.12])
      ease = 5
    }
    this.pose = this.springs.step(this.pose, target, Math.min(dt, 0.1), ease * 1.7)
    this.wet = tumbling || surf.under > 0.2 ? 1 : lerp(this.wet, 0.5, 1 - Math.exp(-dt * 0.12))
    this.finish(dt, time, tumbling ? new THREE.Vector3() : new THREE.Vector3(surf.vx, 0, surf.vz), mode === 'stand' ? surf.speed : 0)
    this.leash.update(this.root, this.board, this.bones.RightFoot, time, tumbling, this.sunk)
  }

  private ridePose(surf: SurfPhysics, time: number): Pose {
    const s = surf.turn // +1 leaning to his left (heels), -1 to his right (toes)
    const heel = Math.max(0, s)
    const toe = Math.max(0, -s)
    const fast = smoothstep(5, 9, surf.speed)
    const p = mix(RIDE, BARREL, clamp((surf.inBarrel ? 0.9 : 0) + fast * 0.22 + Math.abs(s) * 0.3, 0, 1))
    // Small corrections never stop: weight drifts between the feet and the hands balance it.
    const drift = Math.sin(time * 1.7) * 0.6 + Math.sin(time * 2.9 + 1) * 0.4
    const quick = Math.sin(time * 5.3) * 0.6 + Math.sin(time * 8.3) * 0.4
    const sink = clamp(this.load * 0.012, -0.07, 0.13) + Math.abs(s) * 0.1
    const steep = clamp(surf.slope, -0.2, 0.9)
    const add = (a: V3, x: number, y: number, z = 0): V3 => [a[0] + x, a[1] + y, a[2] + z]
    return {
      ...p,
      hips: add(p.hips, s * 0.1 + drift * 0.012, -sink, drift * 0.03 - steep * 0.07 + surf.trim * 0.13),
      hipUp: add(p.hipUp, s * 0.3, 0, -steep * 0.15), hipFront: add(p.hipFront, heel * 0.25, 0, s * 0.35),
      chestUp: add(p.chestUp, s * 0.42 + drift * 0.03, 0, -steep * 0.22 - sink * 0.8),
      chestFront: add(p.chestFront, heel * 0.55 - toe * 0.1, -toe * 0.25 - sink * 0.6, s * 0.3),
      // Eyes go first; the body follows them round the turn.
      look: add(p.look, s * 0.75, -0.04 - toe * 0.1),
      handL: { ...p.handL, pos: add(p.handL.pos, heel * 0.34 - toe * 0.12, quick * 0.022 + heel * 0.12 - toe * 0.2 - sink * 0.5, -Math.abs(s) * 0.08 + drift * 0.03) },
      handR: { ...p.handR, pos: add(p.handR.pos, s * 0.1 - toe * 0.14, -quick * 0.026 + heel * 0.16 - toe * 0.42 - sink * 0.4, toe * 0.16 - drift * 0.03) },
    }
  }

  private paddlePose(dt: number, surf: SurfPhysics, time: number): Pose {
    if (!surf.paddling || surf.caught) return { ...PRONE, chestUp: [0, 0.62, 1], handL: PUSH.handL, handR: PUSH.handR }
    this.stroke += dt * (3.6 + 2.8 * surf.arms)
    const arm = (s: 1 | -1) => {
      // Reach, catch, pull through the water, recover over the top.
      const a = (s > 0 ? 0 : Math.PI) - this.stroke
      const c = Math.cos(a)
      const d = Math.sin(a)
      const h = s > 0 ? PRONE.handL : PRONE.handR
      return {
        ...h,
        pos: [s * (0.36 + 0.07 * Math.max(0, d)), 0.12 + (d > 0 ? 0.24 : 0.3) * d, 0.32 + 0.44 * c] as V3,
        elbow: [s * 0.8, 1, -0.3] as V3,
        fingers: [0, -0.25 - 0.8 * Math.max(0, -d) + 0.2 * c, 0.4 + 0.6 * c] as V3,
        palm: [0, -0.8, -0.6] as V3,
      }
    }
    const roll = Math.sin(this.stroke) * -0.14
    return { ...PRONE, handL: arm(1), handR: arm(-1), chestFront: [roll, -1, 0.55], look: [roll * 0.4, 0.02 + Math.sin(time) * 0.02, 1] }
  }

  /** In a wipeout the physics bodies lead, and the drawing follows. */
  private follow(loose: Tumble) {
    const { rider, board } = loose
    this.root.position.copy(rider.at)
    this.root.quaternion.identity()
    this.figure.quaternion.copy(rider.rot)
    // His pose is drawn around a point below his hips; the body turns about its middle.
    this.figure.position.set(0, -0.3, 0).applyQuaternion(this.figure.quaternion)
    this.board.position.copy(board.at).sub(this.root.position)
    this.board.quaternion.copy(board.rot)
    this.root.updateMatrixWorld(true)
  }

  /** Arms and legs, while the body itself is thrown about by the water. */
  private flail(t: number, time: number): Pose {
    const f = (k: number, a: number) => Math.sin(time * k + a) * (1 - 0.6 * smoothstep(1, 2.4, t))
    return {
      ...RIDE,
      hips: [0, 0.3, 0], chestUp: [f(5, 0) * 0.5, 1, f(4, 1) * 0.6],
      handL: { ...RIDE.handL, pos: [0.5 + f(6, 0) * 0.15, 0.9 + f(7, 1) * 0.35, f(5, 2) * 0.3] },
      handR: { ...RIDE.handR, pos: [-0.5 + f(6, 3) * 0.15, 0.9 + f(5, 4) * 0.35, f(7, 5) * 0.3] },
      footL: { ...RIDE.footL, pos: [0.25, -0.3 + f(6, 2) * 0.2, 0.3 + f(5, 1) * 0.2] },
      footR: { ...RIDE.footR, pos: [-0.2, -0.35 + f(5, 5) * 0.2, -0.3 + f(6, 4) * 0.2] },
      smile: 0,
    }
  }

  private finish(dt: number, time: number, velocity: THREE.Vector3, speed: number, air = BREEZE) {
    const env = this.environment
    if (env && this.shaded[0].envMap !== env) for (const m of this.shaded) {
      m.envMap = env // its own copy, so it can be dimmed
      m.needsUpdate = true
    }
    this.rig.apply(this.pose)
    const b = Math.max(0, 1 - Math.abs(((time * 0.27 + 0.3 * Math.sin(time * 0.2)) % 1) - 0.5) * 30)
    for (const m of this.morphs) {
      m.morphTargetInfluences![0] = clamp(this.pose.smile, 0, 1)
      m.morphTargetInfluences![1] = b
      m.morphTargetInfluences![2] = 0.8 * (1 - clamp(this.pose.smile * 2.5, 0, 1))
    }
    this.skin.roughness = lerp(0.56, 0.36, this.wet)
    this.skin.clearcoat = this.wet * 0.66
    this.skin.clearcoatNormalScale.setScalar(0.04 + this.wet)
    this.skin.normalScale.setScalar(0.06 + this.wet * 0.12)
    this.shorts.color.setScalar(lerp(1, 0.5, this.wet))
    this.shorts.roughness = lerp(0.85, 0.45, this.wet)
    this.root.updateMatrixWorld(true)
    this.headWorld.copy(this.head.matrixWorld)
    for (const x of this.balls) x.ball.c.copy(x.at).applyMatrix4(this.bones[x.bone].matrixWorld)
    this.hair.under = this.sunk
    // Hair lives in world space, so moving through the air streams it out by itself.
    const wind = air.clone().multiplyScalar(speed ? 1 : 0.65).addScaledVector(velocity, -0.12)
    wind.y += speed * 0.06
    this.hair.update(dt, this.headWorld, this.balls.map((x) => x.ball), wind, time)
  }

  /** Where his face is, for the camera. */
  face(out: THREE.Vector3) {
    return out.setFromMatrixPosition(this.headWorld)
  }
}


function skinMaterial(map: THREE.Texture) {
  const film = droplets()
  const m = new THREE.MeshPhysicalMaterial({
    map, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.16, specularIntensity: 0.6,
    normalMap: film, clearcoatNormalMap: film,
  })
  m.color.setRGB(1.0, 1.24, 1.36) // the photo runs red under a low sun
  m.onBeforeCompile = (s) => {
    // The sun on wet skin is bright, but never a lamp: past this it would flare on the lens.
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\n gl_FragColor.rgb = min(gl_FragColor.rgb, vec3(2.2));').replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        // Light soaks into skin and spreads, red furthest, so shadows have soft warm edges.
        float sssN = dot(normal, directionalLights[0].direction);
        vec3 wrap = vec3(0.34, 0.13, 0.08);
        vec3 soft = clamp((vec3(sssN) + wrap) / (1.0 + wrap), 0.0, 1.0) - max(sssN, 0.0);
        float rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0) * max(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * (max(soft, 0.0) * 0.1 + vec3(0.5, 0.2, 0.11) * rim * 0.2);
      #endif`,
    )
  }
  return m
}

/** Fine skin relief with beads of sea water on it, as a repeating surface tilt. */
function droplets() {
  const N = 256
  const h = new Float32Array(N * N)
  const bump = (x: number, y: number, r: number, k: number, stretch: number) => {
    for (let j = -Math.ceil(r * stretch); j <= r * stretch; j++) for (let i = -Math.ceil(r); i <= r; i++) {
      const d = (i / r) ** 2 + (j / (r * stretch)) ** 2
      if (d < 1) {
        const at = ((Math.round(y + j) + N) % N) * N + ((Math.round(x + i) + N) % N)
        h[at] = Math.max(h[at], Math.sqrt(1 - d) * k * r)
      }
    }
  }
  for (let i = 0; i < 900; i++) bump(Math.random() * N, Math.random() * N, 2 + Math.random() * 5, 0.05, 1)
  for (let i = 0; i < 150; i++) bump(Math.random() * N, Math.random() * N, 1.6 + 5 * Math.random() ** 4, 0.75, 1 + Math.random() * 0.6)
  const data = new Uint8Array(N * N * 4)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const at = (a: number, b: number) => h[((b + N) % N) * N + ((a + N) % N)]
    const n = new THREE.Vector3(at(x - 1, y) - at(x + 1, y), at(x, y - 1) - at(x, y + 1), 2).normalize()
    data.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], (y * N + x) * 4)
  }
  const t = new THREE.DataTexture(data, N, N)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.setScalar(17)
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

/** Creases in the cloth: long soft folds falling from the waist and pulled across the lap. */
function folds() {
  const c = document.createElement('canvas')
  c.width = c.height = 512
  const g = c.getContext('2d')!
  g.fillStyle = '#808080'
  g.fillRect(0, 0, 512, 512)
  g.filter = 'blur(5px)'
  for (let i = 0; i < 90; i++) {
    const x = Math.random() * 512
    const y = Math.random() * 460
    const lean = (Math.random() - 0.5) * 120
    g.strokeStyle = `rgb(${Math.random() > 0.5 ? '255 255 255' : '0 0 0'} / ${0.1 + Math.random() * 0.22})`
    g.lineWidth = 5 + Math.random() * 14
    g.beginPath()
    g.moveTo(x, y)
    g.quadraticCurveTo(x + lean * 0.2, y + 60, x + lean, y + 90 + Math.random() * 110)
    g.stroke()
  }
  const t = new THREE.CanvasTexture(c)
  t.flipY = false
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  return t
}

/** A tied cord at the front of the waistband. */
function drawcord(shorts: THREE.SkinnedMesh, bones: Record<string, THREE.Object3D>) {
  const p = shorts.geometry.attributes.position
  let top = -1
  for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i))
  const at = new THREE.Vector3(0, top - 0.02, -1)
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 0.03 && p.getY(i) > top - 0.05) at.z = Math.max(at.z, p.getZ(i))
  const hips = new THREE.Vector3().setFromMatrixPosition(bones.Hips.matrixWorld)
  const cord = new THREE.MeshStandardMaterial({ color: '#e6dcc4', roughness: 0.9 })
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const strings = [
    [v(0, 0, 0.004), v(0.016, 0.012, 0.01), v(0.03, 0, 0.009), v(0.014, -0.006, 0.01), v(0, 0, 0.007)],
    [v(0, 0, 0.004), v(-0.017, 0.01, 0.01), v(-0.029, -0.003, 0.009), v(-0.013, -0.007, 0.01), v(0, 0, 0.007)],
    [v(0, 0, 0.006), v(0.008, -0.03, 0.012), v(0.013, -0.075, 0.015)],
    [v(0, 0, 0.006), v(-0.006, -0.028, 0.012), v(-0.015, -0.09, 0.015)],
  ]
  for (const s of strings) {
    const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(s), 16, 0.0022, 6), cord)
    m.position.copy(at).sub(hips)
    m.castShadow = true
    bones.Hips.add(m)
  }
}

/** Boardshort fabric: faded navy with big hibiscus flowers. */
function print() {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const g = c.getContext('2d')!
  g.fillStyle = '#17435a'
  g.fillRect(0, 0, 1024, 1024)
  const flower = (x: number, y: number, r: number, a: number, col: string) => {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    for (let i = 0; i < 5; i++) {
      g.rotate((Math.PI * 2) / 5)
      const grad = g.createRadialGradient(0, 0, r * 0.05, 0, -r * 0.5, r)
      grad.addColorStop(0, '#8f2b2b')
      grad.addColorStop(0.35, col)
      grad.addColorStop(1, '#f6d9b8')
      g.fillStyle = grad
      g.beginPath()
      g.moveTo(0, 0)
      g.bezierCurveTo(-r * 0.75, -r * 0.35, -r * 0.5, -r * 1.05, 0, -r * 0.95)
      g.bezierCurveTo(r * 0.5, -r * 1.05, r * 0.75, -r * 0.35, 0, 0)
      g.fill()
    }
    g.strokeStyle = '#f2c14b'
    g.lineWidth = r * 0.07
    g.beginPath()
    g.moveTo(0, 0)
    g.quadraticCurveTo(r * 0.25, -r * 0.3, r * 0.5, -r * 0.4)
    g.stroke()
    g.restore()
  }
  const leaf = (x: number, y: number, r: number, a: number) => {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.fillStyle = '#2b7f78'
    g.beginPath()
    g.moveTo(0, 0)
    g.quadraticCurveTo(r * 0.45, -r * 0.6, 0, -r * 1.5)
    g.quadraticCurveTo(-r * 0.45, -r * 0.6, 0, 0)
    g.fill()
    g.restore()
  }
  const spots = [[150, 260, 105], [430, 520, 120], [720, 250, 110], [900, 600, 115], [170, 780, 115], [620, 840, 105]]
  for (const [x, y, r] of spots) for (let i = 0; i < 4; i++) leaf(x, y, r * 1.05, i * 1.55 + x)
  spots.forEach(([x, y, r], i) => flower(x, y, r, i * 1.3, i % 2 ? '#e4694c' : '#ef8f5a'))
  g.fillStyle = '#123a4e'
  g.fillRect(0, 0, 1024, 92)
  g.fillStyle = 'rgb(240 228 200 / 0.5)'
  for (let x = 0; x < 1024; x += 9) g.fillRect(x, 84, 5, 2)
  g.fillRect(0, 985, 1024, 4)
  for (let i = 0; i < 60000; i++) {
    g.fillStyle = `rgb(${Math.random() > 0.5 ? '255 255 255' : '0 0 0'} / 0.05)`
    g.fillRect(Math.random() * 1024, Math.random() * 1024, 3, 1)
  }
  const t = new THREE.CanvasTexture(c)
  t.flipY = false
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}

function iris() {
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 512
  const g = c.getContext('2d')!
  // The white of an eye is never white: pinker at the corners, shaded by the lid above.
  const white = g.createRadialGradient(512, 256, 40, 512, 256, 190)
  white.addColorStop(0, '#cfc6bc')
  white.addColorStop(1, '#a8877a')
  g.fillStyle = white
  g.fillRect(0, 0, 1024, 512)
  g.translate(512, 256)
  const r = 66
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, r)
  grad.addColorStop(0, '#6d5426')
  grad.addColorStop(0.5, '#4d5c3a')
  grad.addColorStop(0.86, '#33473c')
  grad.addColorStop(1, '#101a18')
  g.fillStyle = grad
  g.beginPath()
  g.arc(0, 0, r, 0, 7)
  g.fill()
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * 7
    g.strokeStyle = `rgb(${Math.random() > 0.5 ? '190 185 130' : '18 26 16'} / 0.28)`
    g.beginPath()
    g.moveTo(Math.cos(a) * 26, Math.sin(a) * 26)
    g.lineTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92)
    g.stroke()
  }
  g.fillStyle = '#080a0a'
  g.beginPath()
  g.arc(0, 0, 25, 0, 7)
  g.fill()
  const lid = g.createLinearGradient(0, -95, 0, 60)
  lid.addColorStop(0, 'rgb(30 14 8 / 0.92)')
  lid.addColorStop(0.45, 'rgb(40 20 12 / 0.38)')
  lid.addColorStop(1, 'rgb(40 20 12 / 0)')
  g.fillStyle = lid
  g.fillRect(-512, -256, 1024, 512)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
