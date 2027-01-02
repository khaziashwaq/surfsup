import * as THREE from 'three'
import { Skin, type SkinMaps } from './skin'
import { Rig, type Pose, type V3 } from './rig'
import { STAND } from './poses'
import { Moves } from './Moves'
import type { Person } from './people'
import { Hair, type Ball, type Skull } from './hair'
import { Leash, makeBoard } from './board'
import { shared } from '../world/light'
import { clamp, damp, lerp, smoothstep } from '../core/math'
import type { SurfPhysics } from '../surf/SurfPhysics'
import type { Rider } from '../surf/Rider'

export type SurferData = {
  eyes: V3[]
  eyeRadius: number
  head: V3
  top: number
  roots: V3[]
  rootNormals: V3[]
  skull: Skull
}

const BREEZE = new THREE.Vector3(1.1, 0.1, -2.6) // light offshore wind
const ASHORE = new THREE.Vector3(-1.3, 0.1, 1.1) // on the sand it comes round the side of the face

const LEVEL = new THREE.Quaternion()
const SPOT = new THREE.Vector3()
const TURN = new THREE.Quaternion()

export class Surfer {
  readonly root = new THREE.Group() // on the water, aligned to the board
  readonly board = makeBoard()
  private rig: Rig
  private hair: Hair
  private head: THREE.Object3D
  private balls: { bone: string; at: THREE.Vector3; ball: Ball }[] = []
  private morphs: THREE.Mesh[] = []
  private bones: Record<string, THREE.Object3D> = {}
  private skin: Skin
  private moves: Moves
  private shorts: THREE.MeshStandardMaterial
  private teeth: THREE.Material
  private flesh?: { geometry: THREE.BufferGeometry; below: number }
  private leash = new Leash()
  private wasLoose = false
  private posed = false
  private shaded: THREE.MeshStandardMaterial[] = [] // teeth, eyes and lashes: tucked away from most of the sky
  /** Counts every hand put into the water. */
  get strokes() {
    return Math.floor(this.moves.stroke / Math.PI)
  }
  private sunk = 0
  private wet = 0.35
  private headWorld = new THREE.Matrix4()
  /** From the joint his head turns on: how far up his eyes are, and how far forward. */
  readonly brow: { up: number; out: number }

  /** Sky light, for the parts that need it dimmed. */
  environment: THREE.Texture | null = null

  constructor(parent: THREE.Object3D, figure: THREE.Group, meta: SurferData, maps: SkinMaps, person: Person, suit: THREE.Texture | null, locks = 10) {
    this.skin = new Skin(maps)
    const shorts = this.shorts = suit ? neoprene(suit) : new THREE.MeshStandardMaterial({ map: print(person.shorts.style, person.shorts.colours), normalMap: weave(), normalScale: new THREE.Vector2(0.45, 0.45), roughness: 0.82, side: THREE.DoubleSide })
    const teeth = this.teeth = new THREE.MeshBasicMaterial({ color: '#80786a' }) // lit by nothing in there; a flat warm ivory reads best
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
      if (m.name === 'body') this.flesh = headLast(m)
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
    this.moves = new Moves(this.rig, { ankle: ankle - 0.078, leg: this.rig.restPosition('LeftUpLeg').y - ankle - 0.936, chest: front - 0.191 })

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

    this.brow = { up: meta.eyes[0][1] - headRest.y, out: meta.eyes[0][2] - headRest.z }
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
  get gait() {
    return this.moves.gait
  }
  /** Put a hand out against something at this place in the world. */
  fend(time: number, x: number, z: number) {
    const { x: dx, z: dz } = this.root.worldToLocal(new THREE.Vector3(x, this.root.position.y, z))
    this.moves.fend(time, dx, dz)
  }
  throwShaka(time: number, seconds?: number) {
    this.moves.throwShaka(time, seconds)
  }

  /** Where one of his joints is when he stands at rest, to build his body from. */
  rest = (bone: string) => this.rig.restPosition(bone)

  /** Title screen: stood on the sand by his board. */
  stand(dt: number, time: number, at: THREE.Vector3, facing: number, eye: THREE.Vector3) {
    this.root.position.copy(at)
    this.root.rotation.set(0, facing, 0)
    this.root.updateMatrixWorld()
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
    p = this.moves.withShaka(p, time, this.root.worldToLocal(eye.clone()), 'L', [0.36, 1.4, 0.3])
    this.rig.ground = undefined
    this.rig.apply(this.moves.fitted(p))
    this.smile = p.smile
    this.wet = 0.45 // straight out of the water
    this.leash.mesh.visible = false
    this.finish(dt, time, new THREE.Vector3(), 0, ASHORE)
  }

  /** Tells his body what to do next, then draws what it did. */
  update(dt: number, surf: SurfPhysics, rider: Rider, time: number, eye: THREE.Vector3) {
    const { mode } = surf
    const { root, moves } = this
    const wading = mode === 'wade'
    if (this.posed) {
      // Straight from the beach into the water.
      this.board.position.setScalar(0)
      this.board.quaternion.identity()
      this.posed = false
      moves.quiet()
    }
    const held = this.board.matrixWorld.clone()
    const tumbling = rider.loose
    if (tumbling) {
      root.position.copy(rider.hips.at as THREE.Vector3)
      root.quaternion.identity()
    } else {
      root.position.copy(rider.deck.at as THREE.Vector3)
      root.quaternion.copy(rider.deck.rot as THREE.Quaternion)
    }
    root.updateMatrixWorld()
    const local = root.matrixWorld.clone().invert()
    if (tumbling) {
      this.board.position.copy(rider.board.at as THREE.Vector3).sub(root.position)
      this.board.quaternion.copy(rider.board.rot as THREE.Quaternion)
    } else {
      // On the way to or from a walk the board stays where it was and is drawn into place.
      if (this.wasLoose && wading) held.premultiply(local).decompose(this.board.position, this.board.quaternion, SPOT)
      const ease = damp(4.5, dt)
      if (wading) {
        // Under his arm, deck to his side; or flat on the water beside him.
        const step = Math.sin(moves.gait * Math.PI * 4) * lerp(0.015, 0.03, moves.run) * moves.pace
        SPOT.set(lerp(-0.285, -0.56, moves.afloat), lerp(1.03 - Math.max(0, surf.bottom) + step, 0.02, moves.afloat), lerp(0.12, 0.3, moves.afloat))
        TURN.setFromEuler(new THREE.Euler(lerp(-0.07, -0.02, moves.afloat), 0, lerp(1.5, 0.03 * Math.sin(time * 1.7), moves.afloat)))
        this.board.position.lerp(SPOT, ease)
        this.board.quaternion.slerp(TURN, ease)
      } else if (this.wasLoose) {
        this.board.position.setScalar(0)
        this.board.quaternion.identity()
      } else {
        this.board.position.multiplyScalar(1 - ease)
        this.board.quaternion.slerp(LEVEL, ease)
      }
    }
    this.wasLoose = tumbling
    const { at } = rider.hips
    this.sunk = tumbling ? smoothstep(0, 0.4, surf.sea.height(at.x, at.z) - at.y - 0.4) : smoothstep(0.2, 0.6, surf.under)

    moves.update(dt, surf, rider, time, eye.clone().applyMatrix4(local))
    const turn = root.quaternion.clone().invert()
    const { handL, handR, smile } = moves.pose
    this.smile = lerp(this.smile, tumbling ? 0 : smile, damp(6, dt))
    const slack = [0.25, 0.22, 0.28, 0.34, 0.38]
    this.rig.drive(
      new THREE.Vector3().copy(rider.hips.at as THREE.Vector3).add(this.duck).applyMatrix4(local),
      (b) => new THREE.Quaternion().copy(rider.where(b).rot as THREE.Quaternion).premultiply(turn),
      tumbling ? { Left: slack, Right: slack } : { Left: handL.curl, Right: handR.curl }, rider.holding,
    )
    this.wet = tumbling || surf.under > 0.2 || mode === 'climb' ? 1 : lerp(this.wet, 0.5, 1 - Math.exp(-dt * 0.12))
    this.finish(dt, time, tumbling ? new THREE.Vector3() : new THREE.Vector3(surf.vx, 0, surf.vz), mode === 'stand' ? surf.speed : 0)
    this.leash.update(root, this.board, this.bones.RightFoot, time, tumbling, this.sunk)
  }
  private smile = 0
  /** Moves his body, not his board. For keeping it under his eyes when he is seen from the inside. */
  readonly duck = new THREE.Vector3()

  private finish(dt: number, time: number, velocity: THREE.Vector3, speed: number, air = BREEZE) {
    const env = this.environment
    if (env && this.shaded[0].envMap !== env) for (const m of this.shaded) {
      m.envMap = env // its own copy, so it can be dimmed
      m.needsUpdate = true
    }
    const b = Math.max(0, 1 - Math.abs(((time * 0.27 + 0.3 * Math.sin(time * 0.2)) % 1) - 0.5) * 30)
    for (const m of this.morphs) {
      m.morphTargetInfluences![0] = clamp(this.smile, 0, 1)
      m.morphTargetInfluences![1] = b
      m.morphTargetInfluences![2] = 0.8 * (1 - clamp(this.smile * 2.5, 0, 1))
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

  /** Leaves his head out of the picture, for looking out of it. It still throws its shadow. */
  set faceless(hide: boolean) {
    this.flesh?.geometry.setDrawRange(0, hide ? this.flesh.below : Infinity)
    for (const m of [this.skin.head, this.teeth, this.hair.mesh.material as THREE.Material, ...this.shaded]) m.colorWrite = m.depthWrite = !hide
  }

  /** How far off the lens is, in metres. */
  seenFrom(metres: number) {
    this.hair.seenFrom(metres)
  }

  /** Where his face is, for the camera. */
  face(out: THREE.Vector3) {
    return out.setFromMatrixPosition(this.headWorld)
  }
}


/** The body's mesh includes the insides of the mouth and eyes. Sorts them to the end, so they can be left undrawn. */
function headLast({ geometry, skeleton }: THREE.SkinnedMesh) {
  const { skinIndex, skinWeight } = geometry.attributes
  const index = geometry.index!
  const head = skeleton.bones.findIndex((b) => b.name === 'Head')
  const onHead = (v: number) => [0, 1, 2, 3].reduce((sum, k) => sum + (skinIndex.getComponent(v, k) === head ? skinWeight.getComponent(v, k) : 0), 0) > 0.5
  const rest: number[] = []
  const last: number[] = []
  for (let i = 0; i < index.count; i += 3) {
    const t = [index.getX(i), index.getX(i + 1), index.getX(i + 2)]
    ;(t.every(onHead) ? last : rest).push(...t)
  }
  index.array.set([...rest, ...last])
  index.needsUpdate = true
  return { geometry, below: rest.length }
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
