import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { Rig, mix, type Pose, type V3 } from './rig'
import { BARREL, PRONE, PUSH, RIDE, SIT, STAND, TUCK, shaka } from './poses'
import { Hair, type Ball } from './hair'
import { makeBoard } from './board'
import { shared } from './light'
import { TURN_TIME, clamp, lerp, smoothstep, type Sim } from './sim'

type Meta = {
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
  private pose: Pose = SIT
  private stroke = 0
  private bank = 0
  private shakaUntil = 0
  private shakaFrom = -10
  private wet = 0.35
  private headWorld = new THREE.Matrix4()

  static async load(scene: THREE.Scene) {
    const base = import.meta.env.BASE_URL
    const [gltf, meta, map] = await Promise.all([
      new GLTFLoader().loadAsync(`${base}surfer.glb`),
      fetch(`${base}surfer.json`).then((r) => r.json() as Promise<Meta>),
      new THREE.TextureLoader().loadAsync(`${base}skin.jpg`),
    ])
    return new Surfer(scene, gltf.scene, meta, map)
  }

  private constructor(scene: THREE.Scene, figure: THREE.Group, meta: Meta, map: THREE.Texture) {
    this.figure = figure
    map.flipY = false
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    this.skin = skinMaterial(map)
    const shorts = new THREE.MeshStandardMaterial({ map: print(), roughness: 0.82, side: THREE.DoubleSide })
    const teeth = new THREE.MeshPhysicalMaterial({ color: '#e9e2d3', roughness: 0.25 })
    figure.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o
      const m = o as THREE.SkinnedMesh
      if (!m.isSkinnedMesh) return
      m.material = { body: this.skin, shorts, teeth }[m.name]!
      m.castShadow = m.receiveShadow = m.name !== 'teeth'
      m.frustumCulled = false
      if (m.morphTargetInfluences) this.morphs.push(m)
    })
    this.rig = new Rig(figure)
    this.head = this.bones.Head
    const headRest = new THREE.Vector3(...meta.head)

    const eyeTex = iris()
    for (const e of meta.eyes) {
      const eye = new THREE.Mesh(
        new THREE.SphereGeometry(meta.eyeRadius, 28, 20),
        new THREE.MeshPhysicalMaterial({ map: eyeTex, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03 }),
      )
      eye.position.set(...e).sub(headRest)
      eye.rotation.y = -Math.PI / 2
      this.head.add(eye)
    }

    this.hair = new Hair(meta.roots, meta.rootNormals, headRest, meta.eyes[0][1], shared)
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

    this.root.add(figure, this.board)
    scene.add(this.root, this.hair.mesh)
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
  private standingShaka(p: Pose, time: number, eye: THREE.Vector3) {
    if (time > this.shakaUntil) return p
    const local = this.root.worldToLocal(eye.clone())
    const chest = Math.atan2(p.chestFront[0], p.chestFront[2])
    const off = Math.atan2(local.x, local.z) - chest
    const turn = chest + clamp(Math.atan2(Math.sin(off), Math.cos(off)), -0.95, 0.95)
    const amount = smoothstep(0, 0.35, time - this.shakaFrom) * smoothstep(0, 0.35, this.shakaUntil - time)
    const f: V3 = [Math.sin(turn), 0.02, Math.cos(turn)]
    const y = p.hips[1] + 0.47
    const at: V3 = [p.hips[0] + f[2] * 0.4 + f[0] * 0.22, y, p.hips[2] - f[0] * 0.4 + f[2] * 0.22]
    return this.withShaka({ ...p, chestFront: mix(p.chestFront, f, amount) }, time, eye, 'L', at)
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
    const breath = Math.sin(time * 1.5)
    const shift = Math.sin(time * 0.45)
    let p: Pose = {
      ...STAND,
      hips: [0.04 + shift * 0.02, 1.015 + breath * 0.002, 0], hipUp: [0.1, 1, 0],
      chestUp: [-0.03 - shift * 0.03, 1, -0.03 - breath * 0.012],
      look: [-0.15 + Math.sin(time * 0.31) * 0.35, 0.04, 1],
      // Right hand hooked over the near rail.
      handR: { ...STAND.handR, pos: [-0.33, 1.0, -0.015], elbow: [-0.5, 0, -1], fingers: [-0.8, -0.6, -0.05], palm: [-0.1, 0.1, -1], curl: [0.3, 0.16, 0.18, 0.2, 0.24] },
      handL: { ...STAND.handL, pos: [0.32, 0.83, 0.03] },
      footL: { ...STAND.footL, pos: [0.2, 0.085, 0.1] }, footR: { ...STAND.footR, pos: [-0.07, 0.085, -0.03] },
    }
    if (time % 9 > 2.2 && time % 9 < 2.3) this.throwShaka(time, 3)
    p = this.withShaka(p, time, eye, 'L', [0.36, 1.4, 0.3])
    this.pose = p
    this.finish(dt, time, new THREE.Vector3(), 0)
  }

  update(dt: number, sim: Sim, time: number, eye: THREE.Vector3) {
    const { mode, modeTime } = sim
    const tumbling = mode === 'wipeout'
    const prone = mode === 'prone' || (mode === 'done' && sim.rideTime === 0)
    const standing = mode === 'stand' || (mode === 'done' && sim.rideTime > 0)

    // Lie the board on the water, facing where it is heading. Sitting, he faces out to sea.
    const swing = mode === 'sit' ? Math.PI : mode === 'prone' ? Math.PI * (1 - smoothstep(0, TURN_TIME, modeTime)) : 0
    const yaw = sim.heading + swing
    const e = 0.55
    const normal = new THREE.Vector3(
      sim.height(sim.x - e, sim.z) - sim.height(sim.x + e, sim.z), 2 * e,
      sim.height(sim.x, sim.z - e) - sim.height(sim.x, sim.z + e),
    ).normalize()
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    const left = new THREE.Vector3().crossVectors(normal, forward).normalize()
    forward.crossVectors(left, normal)
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, normal, forward))
    this.bank = lerp(this.bank, standing ? sim.turn * -0.5 : 0, 1 - Math.exp(-dt * 7))
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.bank))
    // At speed the nose planes up slightly.
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), standing ? -0.07 : prone ? -0.03 : 0.02 * Math.sin(time * 1.3)))
    this.root.quaternion.slerp(q, mode === 'prone' && modeTime < TURN_TIME ? 1 : 1 - Math.exp(-dt * 13))
    const bob = mode === 'sit' || mode === 'prone' ? Math.sin(time * 1.6) * 0.012 : 0
    this.root.position.set(sim.x, sim.y - (standing ? 0.02 : mode === 'sit' ? 0.06 : 0.035) + bob, sim.z)
    this.root.updateMatrixWorld()

    this.board.rotation.set(0, 0, 0)
    this.board.position.set(0, 0, 0)
    this.figure.position.set(0, 0, 0)
    this.figure.rotation.set(0, 0, 0)

    let target: Pose
    let ease = 9
    if (standing) {
      const pop = mode === 'stand' ? modeTime / POP_TIME : 1
      target = this.ridePose(sim, time)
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
      target = this.standingShaka(target, time, eye)
    } else if (prone) {
      target = this.paddlePose(dt, sim, time)
      ease = modeTime < TURN_TIME ? 7 : 16
    } else if (tumbling) {
      target = this.tumble(sim, time)
    } else {
      const sway = Math.sin(time * 1.6) * 0.03
      target = { ...SIT, chestUp: [sway, 1, 0.1 + Math.sin(time * 1.1) * 0.02], look: [Math.sin(time * 0.35) * 0.45, 0, 1] }
      target = this.withShaka(target, time, eye, 'R', [-0.34, 0.86, 0.12])
      ease = 5
    }
    this.pose = mix(this.pose, target, 1 - Math.exp(-dt * ease))
    this.wet = tumbling ? 1 : lerp(this.wet, 0.3, 1 - Math.exp(-dt * 0.12))
    this.finish(dt, time, new THREE.Vector3(sim.vx, 0, sim.vz), sim.mode === 'stand' ? sim.speed : 0)
  }

  private ridePose(sim: Sim, time: number): Pose {
    const s = sim.turn // +1 leaning to his left
    const fast = smoothstep(5, 9, sim.speed)
    const p = mix(RIDE, BARREL, clamp((sim.inBarrel ? 0.9 : 0) + fast * 0.2 + Math.abs(s) * 0.35, 0, 1))
    const w = Math.sin(time * 5.3) * 0.02 + Math.sin(time * 8.9) * 0.012
    const add = (a: V3, x: number, y: number, z = 0): V3 => [a[0] + x, a[1] + y, a[2] + z]
    return {
      ...p,
      hips: add(p.hips, s * 0.09, Math.sin(time * 4.1) * 0.01),
      hipUp: add(p.hipUp, s * 0.28, 0), chestUp: add(p.chestUp, s * 0.4, 0), chestFront: add(p.chestFront, s * 0.35, 0),
      look: add(p.look, s * 0.5, 0),
      handL: { ...p.handL, pos: add(p.handL.pos, s * 0.24, w - Math.abs(s) * 0.1 + s * 0.1) },
      handR: { ...p.handR, pos: add(p.handR.pos, s * 0.12, -w * 1.4 - s * 0.14) },
    }
  }

  private paddlePose(dt: number, sim: Sim, time: number): Pose {
    const paddling = !sim.caught && sim.arms > 0 && sim.modeTime > TURN_TIME * 0.5
    if (!paddling) return { ...PRONE, chestUp: [0, 0.62, 1], handL: PUSH.handL, handR: PUSH.handR }
    this.stroke += dt * (4.4 + 2 * sim.arms)
    const arm = (s: 1 | -1) => {
      // Reach, catch, pull through the water, recover over the top.
      const a = this.stroke + (s > 0 ? 0 : Math.PI)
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
    const roll = Math.sin(this.stroke) * 0.14
    return { ...PRONE, handL: arm(1), handR: arm(-1), chestFront: [roll, -1, 0.55], look: [roll * 0.4, 0.02 + Math.sin(time) * 0.02, 1] }
  }

  private tumble(sim: Sim, time: number): Pose {
    const t = sim.modeTime
    const f = (k: number, a: number) => Math.sin(time * k + a)
    const hop = clamp(t * 3, 0, 1)
    this.figure.rotation.set(t * 4.2, t * 1.7, t * 2.4)
    this.figure.position.set(0, Math.sin(Math.min(t * 2.2, Math.PI)) * 0.8 - hop * 0.6 - Math.max(0, t - 1.2) * 0.25, 0.5 * hop)
    this.board.rotation.set(-t * 3.6, t * 2.6, t * 1.8)
    this.board.position.set(1.2 * hop, Math.max(0, Math.sin(Math.min(t * 1.7, Math.PI))) * 2, -0.9 * hop)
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

  private finish(dt: number, time: number, velocity: THREE.Vector3, speed: number) {
    this.rig.apply(this.pose)
    const b = Math.max(0, 1 - Math.abs(((time * 0.27 + 0.3 * Math.sin(time * 0.2)) % 1) - 0.5) * 30)
    for (const m of this.morphs) {
      m.morphTargetInfluences![0] = clamp(this.pose.smile, 0, 1)
      m.morphTargetInfluences![1] = b
      m.morphTargetInfluences![2] = 0.8 * (1 - clamp(this.pose.smile * 2.5, 0, 1))
    }
    this.skin.roughness = lerp(0.5, 0.3, this.wet)
    this.skin.clearcoat = 0.15 + this.wet * 0.55
    this.root.updateMatrixWorld(true)
    this.headWorld.copy(this.head.matrixWorld)
    for (const x of this.balls) x.ball.c.copy(x.at).applyMatrix4(this.bones[x.bone].matrixWorld)
    this.hair.wet = this.wet
    // Hair lives in world space, so moving through the air streams it out by itself.
    const wind = BREEZE.clone().multiplyScalar(speed ? 1 : 0.65).addScaledVector(velocity, -0.12)
    wind.y += speed * 0.06
    this.hair.update(dt, this.headWorld, this.balls.map((x) => x.ball), wind, time)
  }

  /** Where his face is, for the camera. */
  face(out: THREE.Vector3) {
    return out.setFromMatrixPosition(this.headWorld)
  }
}


function skinMaterial(map: THREE.Texture) {
  const m = new THREE.MeshPhysicalMaterial({ map, roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.35, specularIntensity: 0.7 })
  // Light bleeding through skin: a soft red band where the sun's light falls away.
  m.color.setRGB(1.05, 1.28, 1.4) // the photo runs red under a low sun
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float sssN = dot(normal, directionalLights[0].direction);
        float band = smoothstep(-0.45, 0.05, sssN) * (1.0 - smoothstep(0.05, 0.6, sssN));
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.0, 0.32, 0.18) * directionalLights[0].color * band * 0.05;
      #endif`,
    )
  }
  return m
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
  g.fillStyle = '#efe3c8'
  g.fillRect(0, 0, 1024, 74)
  g.fillStyle = 'rgb(20 50 60 / 0.35)'
  g.fillRect(0, 70, 1024, 5)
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
  g.fillStyle = '#e8dfd6'
  g.fillRect(0, 0, 1024, 512)
  g.translate(512, 256)
  const r = 66
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, r)
  grad.addColorStop(0, '#7d6a3c')
  grad.addColorStop(0.55, '#4f7a72')
  grad.addColorStop(0.9, '#2c5156')
  grad.addColorStop(1, '#14272b')
  g.fillStyle = grad
  g.beginPath()
  g.arc(0, 0, r, 0, 7)
  g.fill()
  for (let i = 0; i < 160; i++) {
    const a = Math.random() * 7
    g.strokeStyle = `rgb(${Math.random() > 0.5 ? '200 215 190' : '15 40 42'} / 0.28)`
    g.beginPath()
    g.moveTo(Math.cos(a) * 26, Math.sin(a) * 26)
    g.lineTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92)
    g.stroke()
  }
  g.fillStyle = '#080a0a'
  g.beginPath()
  g.arc(0, 0, 25, 0, 7)
  g.fill()
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
