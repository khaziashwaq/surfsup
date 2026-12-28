import * as THREE from 'three'
import { Skin, type SkinMaps } from './skin'
import { Rig, Springs, mix, type Pose, type V3 } from './rig'
import { BARREL, DIVE, PRONE, PUSH, RIDE, SIT, STAND, TUCK, shaka, wadePose } from './poses'
import type { Person } from './people'
import { Hair, type Ball, type Skull } from './hair'
import { Leash, deckAt, makeBoard } from './board'
import { shared } from '../world/light'
import { clamp, damp, lerp, smoothstep } from '../core/math'
import type { SurfPhysics } from '../surf/SurfPhysics'
import type { BodyPose, Tumble } from '../surf/Tumble'

export type SurferData = {
  eyes: V3[]
  eyeRadius: number
  head: V3
  top: number
  roots: V3[]
  rootNormals: V3[]
  skull: Skull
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
  private skin: Skin
  private build: { ankle: number; leg: number; chest: number } // how he differs from the body the poses were drawn for, in metres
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
  private onBoard = false
  private bank = 0
  private shakaUntil = 0
  private shakaFrom = -10
  private wet = 0.35
  private headWorld = new THREE.Matrix4()

  /** Sky light, for the parts that need it dimmed. */
  environment: THREE.Texture | null = null

  constructor(parent: THREE.Object3D, figure: THREE.Group, meta: SurferData, maps: SkinMaps, person: Person, suit: THREE.Texture | null, locks = 10) {
    this.figure = figure
    this.skin = new Skin(maps)
    const shorts = this.shorts = suit ? neoprene(suit) : new THREE.MeshStandardMaterial({ map: print(person.shorts.style, person.shorts.colours), normalMap: weave(), normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.82, side: THREE.DoubleSide })
    const teeth = new THREE.MeshBasicMaterial({ color: '#80786a' }) // lit by nothing in there; a flat warm ivory reads best
    const lashes = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.9, specularIntensity: 0.15, side: THREE.DoubleSide, envMapIntensity: 0.5 })
    figure.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o
      const m = o as THREE.SkinnedMesh
      if (!m.isSkinnedMesh) return
      m.material = { body: this.skin.body, head: this.skin.head, shorts, teeth, lashes }[m.name]!
      m.castShadow = m.name === 'body' || m.name === 'head' || m.name === 'shorts'
      m.receiveShadow = true
      if (m.name === 'shorts' && !suit) drawcord(m, this.bones)
      m.frustumCulled = false
      if (m.morphTargetInfluences) this.morphs.push(m)
    })
    this.shaded.push(lashes)
    this.rig = new Rig(figure)
    this.head = this.bones.Head
    const headRest = new THREE.Vector3(...meta.head)
    const ankle = this.rig.restPosition('LeftFoot').y
    const spine = this.rig.restPosition('Spine2')
    let front = 0
    figure.traverse((o) => {
      const p = (o as THREE.Mesh).geometry?.attributes.position
      if (o.name === 'body' || o.name === 'shorts') for (let i = 0; i < p.count; i++) {
        if (Math.abs(p.getY(i) - spine.y) < 0.1 && Math.abs(p.getX(i)) < 0.15) front = Math.max(front, p.getZ(i) - spine.z)
      }
    })
    this.build = { ankle: ankle - 0.078, leg: this.rig.restPosition('LeftUpLeg').y - ankle - 0.936, chest: front - 0.191 }

    const eyeTex = iris(person.eyes)
    for (const e of meta.eyes) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(meta.eyeRadius, 28, 20),
        new THREE.MeshPhysicalMaterial({ map: eyeTex, roughness: 0.6, specularIntensity: 0, clearcoat: 0.6, clearcoatRoughness: 0.04, envMapIntensity: 0.6 }),
      )
      this.shaded.push(eye.material)
      eye.position.set(...e).sub(headRest)
      eye.rotation.set(0.10, -Math.PI / 2, 0, 'XYZ')
      this.head.add(eye)
    }

    this.hair = new Hair(meta.roots, meta.rootNormals, headRest, meta.eyes[0][1], meta.skull, shared, person.hair, locks)
    const ball = (bone: string, x: number, y: number, z: number, r: number) =>
      this.balls.push({ bone, at: new THREE.Vector3(x, y, z), ball: { c: new THREE.Vector3(), r } })
    const eyeUp = meta.eyes[0][1] - meta.head[1]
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
    this.board.position.set(-0.68, 1.17, -0.06)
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
      handR: { ...STAND.handR, pos: [-0.365, 0.985, 0.05], elbow: [-0.6, -0.2, -1], fingers: [-0.45, 0.25, -1], palm: [-1, 0, 0.35], curl: [0.35, 0.3, 0.32, 0.36, 0.4] },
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
    this.onBoard = !tumbling && !wading && this.board.position.lengthSq() < 0.01

    if (!tumbling) this.rig.letGo = Math.max(0, this.rig.letGo - dt / 1.1)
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
      target = PRONE // where he will find himself next; until then the water decides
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
        pos: [s * (0.39 + 0.05 * Math.abs(d)), 0.12 + (d > 0 ? 0.24 : 0.3) * d, 0.32 + 0.44 * c] as V3,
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
    this.figure.position.setScalar(0)
    this.figure.quaternion.identity()
    this.rig.drive((bone) => loose.where(bone).rot)
    this.board.position.copy(board.at).sub(this.root.position)
    this.board.quaternion.copy(board.rot)
    this.root.updateMatrixWorld(true)
  }

  /** How he and the board are at this moment, for the physics to take over from. */
  held = (): BodyPose => {
    const turns = Object.fromEntries(Object.entries(this.bones).map(([n, b]) => [n, b.getWorldQuaternion(new THREE.Quaternion())]))
    return { hips: this.bones.Hips.getWorldPosition(new THREE.Vector3()), turns, board: { at: this.board.getWorldPosition(new THREE.Vector3()), rot: this.board.getWorldQuaternion(new THREE.Quaternion()) } }
  }

  /** The poses were drawn for one body. Longer legs stand taller and reach further back, a deeper chest lies higher, a thicker foot keeps its sole on the deck. */
  private fitted(p: Pose): Pose {
    const { leg, ankle, chest } = this.build
    const upright = clamp(p.hipUp[1], 0, 1)
    const flat = clamp(-p.hipFront[1], 0, 1)
    const foot = (f: Pose['footL']): Pose['footL'] => {
      const n = ankle / Math.hypot(...f.sole)
      return { ...f, pos: [f.pos[0] + f.sole[0] * n, f.pos[1] + f.sole[1] * n, f.pos[2] + f.sole[2] * n - flat * leg * 1.05] }
    }
    const rise = upright * (ankle + leg * clamp(p.hips[1] / 1.05, 0, 1)) + flat * chest
    return { ...p, hips: [p.hips[0], p.hips[1] + rise, p.hips[2]], footL: foot(p.footL), footR: foot(p.footR) }
  }

  private finish(dt: number, time: number, velocity: THREE.Vector3, speed: number, air = BREEZE) {
    const env = this.environment
    if (env && this.shaded[0].envMap !== env) for (const m of this.shaded) {
      m.envMap = env // its own copy, so it can be dimmed
      m.needsUpdate = true
    }
    this.rig.ground = this.onBoard ? deckAt : undefined
    if (!this.wasLoose) this.rig.apply(this.fitted(this.pose))
    const b = Math.max(0, 1 - Math.abs(((time * 0.27 + 0.3 * Math.sin(time * 0.2)) % 1) - 0.5) * 30)
    for (const m of this.morphs) {
      m.morphTargetInfluences![0] = clamp(this.pose.smile, 0, 1)
      m.morphTargetInfluences![1] = b
      m.morphTargetInfluences![2] = 0.8 * (1 - clamp(this.pose.smile * 2.5, 0, 1))
    }
    this.skin.wetness = this.wet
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


/** Close-woven cloth with a little slubbing, as a repeating surface tilt. */
function weave() {
  const N = 256
  const h = (x: number, y: number) => {
    const slub = Math.sin((x * 3 + y * 5) * 0.0245 * 1.0) * 0.3 + Math.sin((x * 7 - y * 2) * 0.0245) * 0.3
    return Math.sin(((x + y) * Math.PI) / 4) * 0.55 + Math.sin(((x - y) * Math.PI) / 2) * 0.25 + slub
  }
  const data = new Uint8Array(N * N * 4)
  const n = new THREE.Vector3()
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    n.set(h(x - 1, y) - h(x + 1, y), h(x, y - 1) - h(x, y + 1), 3.2).normalize()
    data.set([n.x * 127 + 128, n.y * 127 + 128, n.z * 127 + 128, 255], (y * N + x) * 4)
  }
  const t = new THREE.DataTexture(data, N, N)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.repeat.set(13, 12)
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 8
  t.needsUpdate = true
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

/** Neoprene: a fine knit over rubber, matt when dry, with a skin of water when wet. The map cuts it off at neck, wrists and ankles. */
function neoprene(map: THREE.Texture) {
  map.flipY = false
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 16
  const knit = weave()
  knit.repeat.set(60, 60)
  return new THREE.MeshPhysicalMaterial({ map, alphaTest: 0.5, normalMap: knit, normalScale: new THREE.Vector2(0.25, 0.25), roughness: 0.78, clearcoat: 0.25, clearcoatRoughness: 0.38 })
}

/** Boardshort cloth, sun-faded: a base colour, printed or cut in two or three more. */
function print(style: string, [base, first, second = first, faint = first]: string[]) {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const g = c.getContext('2d')!
  g.fillStyle = base
  g.fillRect(0, 0, 1024, 1024)
  const petal = (r: number) => {
    g.beginPath()
    g.moveTo(0, -r * 0.1)
    g.bezierCurveTo(-r * 0.62, -r * 0.3, -r * 0.6, -r * 0.92, -r * 0.2, -r * 0.93)
    g.quadraticCurveTo(-r * 0.08, -r * 1.02, r * 0.06, -r * 0.93)
    g.bezierCurveTo(r * 0.5, -r * 1.0, r * 0.62, -r * 0.34, 0, -r * 0.1)
  }
  const flower = (x: number, y: number, r: number, a: number, ink: string) => {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    for (let i = 0; i < 5; i++) {
      g.rotate((Math.PI * 2) / 5 + Math.sin(i * 7 + a) * 0.07)
      g.fillStyle = ink
      petal(r)
      g.fill()
      g.strokeStyle = base // the gaps between petals and the veins are bare cloth
      g.lineWidth = r * 0.045
      g.stroke()
      g.lineWidth = r * 0.02
      for (const v of [-0.22, -0.08, 0.07, 0.21]) {
        g.beginPath()
        g.moveTo(v * r * 0.25, -r * 0.24)
        g.quadraticCurveTo(v * r * 0.9, -r * 0.45, v * r * 1.7, -r * (0.8 - Math.abs(v) * 0.5))
        g.stroke()
      }
    }
    g.lineWidth = r * 0.07
    g.beginPath()
    g.moveTo(0, 0)
    g.quadraticCurveTo(r * 0.2, -r * 0.3, r * 0.48, -r * 0.42)
    g.stroke()
    g.restore()
  }
  const frond = (x: number, y: number, r: number, a: number, ink: string) => {
    g.save()
    g.translate(x, y)
    g.rotate(a)
    g.strokeStyle = ink
    for (let i = 1; i < 13; i++) for (const s of [-1, 1]) {
      const t = i / 13
      g.lineWidth = r * 0.055 * (1 - t * 0.6)
      g.beginPath()
      g.moveTo(0, -r * 1.7 * t)
      g.quadraticCurveTo(s * r * 0.35 * (1 - t * 0.6), -r * (1.7 * t + 0.08), s * r * 0.62 * (1 - t * 0.75), -r * (1.7 * t + 0.34))
      g.stroke()
    }
    g.restore()
  }
  const spots = [[150, 270, 92], [430, 500, 108], [720, 250, 96], [905, 590, 104], [170, 770, 104], [610, 830, 94]]
  if (style === 'hibiscus' || style === 'palm') {
    const big = style === 'palm' ? 1.5 : 1
    for (const [x, y, r] of spots) for (let i = 0; i < 3 * big; i++) for (const side of [-1024, 0, 1024]) frond(x + side, y, r * big, i * 2.1 + x, i % 2 && big > 1 ? first : faint)
    if (big === 1) spots.forEach(([x, y, r], i) => flower(x, y, r, i * 1.3, i % 2 ? first : second))
  }
  if (style === 'stripes') for (const [y, h, ink] of [[560, 120, first], [700, 26, first], [740, 70, second]] as const) {
    g.fillStyle = ink
    g.fillRect(0, y, 1024, h)
  }
  if (style === 'block') {
    g.fillStyle = first
    g.fillRect(0, 600, 1024, 424)
    g.fillStyle = second
    g.fillRect(0, 575, 1024, 40)
  }
  // Waistband, its stitching, and the hem.
  g.fillStyle = base
  g.fillRect(0, 0, 1024, 84)
  g.fillStyle = 'rgb(8 14 20 / 0.22)'
  g.fillRect(0, 0, 1024, 84)
  const shade = (y: number, d: number, k: number) => {
    const f = g.createLinearGradient(0, y - d, 0, y + d)
    f.addColorStop(0, 'rgb(6 14 18 / 0)')
    f.addColorStop(0.5, `rgb(6 14 18 / ${k})`)
    f.addColorStop(1, 'rgb(6 14 18 / 0)')
    g.fillStyle = f
    g.fillRect(0, y - d, 1024, d * 2)
  }
  shade(86, 9, 0.75)
  shade(968, 6, 0.5)
  g.fillStyle = 'rgb(190 190 170 / 0.45)'
  for (let x = 0; x < 1024; x += 8) {
    g.fillRect(x, 78, 5, 1.6)
    g.fillRect(x + 3, 962, 5, 1.6)
  }
  // Salt and sun fade it unevenly, and the thread shows through the ink.
  g.filter = 'blur(38px)'
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgb(${i % 2 ? '205 215 210' : '8 16 22'} / 0.10)`
    g.beginPath()
    g.ellipse(Math.random() * 1024, Math.random() * 1024, 60 + Math.random() * 130, 40 + Math.random() * 90, Math.random() * 3, 0, 7)
    g.fill()
  }
  g.filter = 'none'
  for (let i = 0; i < 90000; i++) {
    g.fillStyle = `rgb(${Math.random() > 0.5 ? '255 255 255' : '0 0 0'} / 0.055)`
    g.fillRect(Math.random() * 1024, Math.random() * 1024, Math.random() > 0.5 ? 3 : 1, 1)
  }
  const t = new THREE.CanvasTexture(c)
  t.flipY = false
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 16
  return t
}

function iris([red, green, blue]: number[]) {
  const ink = (k: number, warm = 0) => `rgb(${red * k + warm * 30} ${green * k + warm * 12} ${blue * k})`
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = 512
  const g = c.getContext('2d')!
  // The white of an eye is never white: pinker at the corners, shaded by the lid above.
  const white = g.createRadialGradient(512, 256, 40, 512, 256, 190)
  white.addColorStop(0, '#b9b0a8')
  white.addColorStop(1, '#8f6f64')
  g.fillStyle = white
  g.fillRect(0, 0, 1024, 512)
  g.translate(512, 256)
  const r = 66
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, r)
  grad.addColorStop(0, ink(0.95, 1))
  grad.addColorStop(0.5, ink(0.85))
  grad.addColorStop(0.86, ink(0.55))
  grad.addColorStop(1, ink(0.18))
  g.fillStyle = grad
  g.beginPath()
  g.arc(0, 0, r, 0, 7)
  g.fill()
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * 7
    g.strokeStyle = Math.random() > 0.5 ? ink(1.6).replace(')', ' / 0.3)') : 'rgb(14 16 14 / 0.3)'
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
  lid.addColorStop(0, 'rgb(30 14 8 / 0.7)')
  lid.addColorStop(0.45, 'rgb(40 20 12 / 0.22)')
  lid.addColorStop(1, 'rgb(40 20 12 / 0)')
  g.fillStyle = lid
  g.fillRect(-512, -256, 1024, 512)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
