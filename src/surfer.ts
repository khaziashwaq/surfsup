import * as THREE from 'three'
import { TURN_TIME, clamp, lerp, smoothstep, type Sim } from './sim'

// Joint positions relative to the board: y up, z towards the nose, +x the rider's left.
const JOINTS = ['hip', 'chest', 'head', 'elbowL', 'elbowR', 'handL', 'handR', 'kneeL', 'kneeR', 'footL', 'footR'] as const
type Joint = (typeof JOINTS)[number]
type Pose = Record<Joint, [number, number, number]>

const SIT: Pose = {
  hip: [0, 0.2, -0.2], chest: [0, 0.68, -0.24], head: [0, 1.0, -0.18],
  elbowL: [0.34, 0.45, -0.12], elbowR: [-0.34, 0.45, -0.12], handL: [0.22, 0.2, 0.14], handR: [-0.22, 0.2, 0.14],
  kneeL: [0.36, 0.14, 0.18], kneeR: [-0.36, 0.14, 0.18], footL: [0.36, -0.3, 0.05], footR: [-0.36, -0.3, 0.05],
}
const PRONE: Pose = {
  hip: [0, 0.2, -0.35], chest: [0, 0.32, 0.16], head: [0, 0.54, 0.4],
  elbowL: [0.38, 0.26, 0.4], elbowR: [-0.38, 0.26, 0.4], handL: [0.42, 0.1, 0.7], handR: [-0.42, 0.1, 0.7],
  kneeL: [0.1, 0.15, -0.8], kneeR: [-0.1, 0.15, -0.8], footL: [0.12, 0.15, -1.2], footR: [-0.12, 0.15, -1.2],
}
const STAND: Pose = {
  hip: [0.1, 0.64, -0.06], chest: [-0.08, 1.06, 0.08], head: [-0.12, 1.4, 0.18],
  elbowL: [-0.14, 1.02, 0.46], elbowR: [-0.02, 1.08, -0.28], handL: [-0.24, 1.0, 0.8], handR: [-0.14, 1.14, -0.62],
  kneeL: [-0.2, 0.42, 0.34], kneeR: [-0.18, 0.42, -0.26], footL: [0, 0.1, 0.46], footR: [0, 0.1, -0.42],
}
const LIMBS: [Joint, Joint, number, 'suit' | 'skin' | 'vest'][] = [
  ['hip', 'chest', 0.15, 'vest'], ['chest', 'head', 0.06, 'skin'],
  ['chest', 'elbowL', 0.055, 'vest'], ['elbowL', 'handL', 0.045, 'skin'],
  ['chest', 'elbowR', 0.055, 'vest'], ['elbowR', 'handR', 0.045, 'skin'],
  ['hip', 'kneeL', 0.085, 'suit'], ['kneeL', 'footL', 0.06, 'skin'],
  ['hip', 'kneeR', 0.085, 'suit'], ['kneeR', 'footR', 0.06, 'skin'],
]
const UP = new THREE.Vector3(0, 1, 0)

export class Surfer {
  readonly root = new THREE.Group()
  private body = new THREE.Group()
  private board = new THREE.Group()
  private joints = Object.fromEntries(JOINTS.map((j) => [j, new THREE.Vector3(...SIT[j])])) as Record<Joint, THREE.Vector3>
  private limbs: { mesh: THREE.Mesh; a: Joint; b: Joint }[] = []
  private head: THREE.Mesh
  private target = new THREE.Vector3()
  private stroke = 0
  private bank = 0

  constructor(scene: THREE.Scene) {
    const mat = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.65 })
    const mats = { suit: mat('#16324a'), skin: mat('#b9764f'), vest: mat('#e8503a') }

    const outline = (w: number, l: number) => {
      const s = new THREE.Shape()
      s.moveTo(0, l)
      s.bezierCurveTo(w * 0.9, l * 0.8, w, l * 0.2, w, -l * 0.1)
      s.bezierCurveTo(w, -l * 0.6, w * 0.8, -l * 0.95, w * 0.5, -l)
      s.lineTo(-w * 0.5, -l)
      s.bezierCurveTo(-w * 0.8, -l * 0.95, -w, -l * 0.6, -w, -l * 0.1)
      s.bezierCurveTo(-w, l * 0.2, -w * 0.9, l * 0.8, 0, l)
      return s
    }
    const deck = new THREE.Mesh(
      new THREE.ExtrudeGeometry(outline(0.27, 1.2), { depth: 0.05, bevelSize: 0.03, bevelThickness: 0.02, bevelSegments: 2 }),
      mat('#ffd34d'),
    )
    const stripe = new THREE.Mesh(new THREE.ShapeGeometry(outline(0.06, 1.12)), mat('#fff6e0'))
    // Shapes are drawn in x/y; lay them flat with the nose towards +z.
    deck.rotation.x = stripe.rotation.x = Math.PI / 2
    stripe.scale.z = -1
    ;(stripe.material as THREE.Material).side = THREE.DoubleSide
    deck.position.y = 0.05
    stripe.position.y = 0.076
    this.board.add(deck, stripe)

    for (const [a, b, r, m] of LIMBS) {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.9, 1, 10), mats[m])
      const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), mats[m])
      this.body.add(mesh, cap)
      this.limbs.push({ mesh, a, b })
      mesh.userData.cap = cap
    }
    this.head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), mats.skin)
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.142, 16, 12, 0, Math.PI * 2, 0, 1.7), mat('#3a2418'))
    hair.rotation.x = -0.45
    this.head.add(hair)
    this.body.add(this.head)
    this.root.add(this.body, this.board)
    scene.add(this.root)
  }

  update(dt: number, sim: Sim, time: number) {
    const { mode, modeTime } = sim
    const tumbling = mode === 'wipeout'
    const prone = mode === 'prone'
    const standing = mode === 'stand' || (mode === 'done' && sim.rideTime > 0 && modeTime < 1.2)
    const pose = standing ? STAND : prone || (mode === 'done' && sim.rideTime === 0) ? PRONE : SIT

    const paddling = prone && !sim.caught && sim.arms > 0 && modeTime > TURN_TIME * 0.6
    if (paddling) this.stroke += dt * 6.5
    // Crouch low when it is fast or inside the barrel.
    const crouch = standing ? 1 - 0.12 * smoothstep(5, 9, sim.speed) - (sim.inBarrel ? 0.22 : 0) : 1
    const ease = 1 - Math.exp(-dt * (standing ? 9 : 8))
    for (const j of JOINTS) {
      const t = this.target.set(...pose[j])
      if (standing) {
        if (!j.startsWith('foot')) t.y = 0.1 + (t.y - 0.1) * crouch
        if (j.startsWith('hand')) t.y += Math.sin(time * 7 + (j === 'handL' ? 0 : 2)) * 0.05
        if (['chest', 'head', 'handL', 'handR', 'elbowL', 'elbowR'].includes(j)) t.x += sim.turn * 0.16
      }
      if (paddling && (j.startsWith('hand') || j.startsWith('elbow'))) {
        const ph = this.stroke + (j.endsWith('L') ? 0 : Math.PI)
        const r = j.startsWith('hand') ? 1 : 0.45
        t.z += Math.cos(ph) * 0.42 * r - 0.15
        t.y += Math.sin(ph) * 0.26 * r
      }
      if (tumbling && !['hip', 'chest'].includes(j)) {
        t.x += Math.sin(time * 9 + j.length * 2) * 0.3
        t.y += Math.cos(time * 8 + j.charCodeAt(0)) * 0.3
      }
      this.joints[j].lerp(t, ease)
    }
    for (const { mesh, a, b } of this.limbs) {
      const p = this.joints[a]
      const q = this.joints[b]
      const dir = this.target.subVectors(q, p)
      const len = dir.length()
      mesh.position.addVectors(p, q).multiplyScalar(0.5)
      mesh.scale.y = len
      mesh.quaternion.setFromUnitVectors(UP, dir.divideScalar(len || 1))
      ;(mesh.userData.cap as THREE.Mesh).position.copy(q)
    }
    this.head.position.copy(this.joints.head)

    // Lie the board on the water, facing where it is heading.
    const swing = mode === 'sit' ? Math.PI : prone ? Math.PI * (1 - smoothstep(0, TURN_TIME, modeTime)) : 0
    const yaw = sim.heading + swing
    const e = 0.5
    const normal = new THREE.Vector3(
      sim.height(sim.x - e, sim.z) - sim.height(sim.x + e, sim.z), 2 * e,
      sim.height(sim.x, sim.z - e) - sim.height(sim.x, sim.z + e),
    ).normalize()
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw))
    const left = new THREE.Vector3().crossVectors(normal, forward).normalize()
    forward.crossVectors(left, normal)
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(left, normal, forward))
    this.bank = lerp(this.bank, standing ? sim.turn * -0.45 : 0, 1 - Math.exp(-dt * 8))
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), this.bank))
    this.root.quaternion.slerp(q, mode === 'prone' && modeTime < TURN_TIME ? 1 : 1 - Math.exp(-dt * 14))
    this.root.position.set(sim.x, sim.y + 0.03, sim.z)

    if (tumbling) {
      const t = modeTime
      const hop = clamp(t * 3, 0, 1)
      this.body.rotation.set(t * 5, t * 2, t * 3)
      this.body.position.set(0, Math.sin(Math.min(t * 2.2, Math.PI)) * 0.9 - hop * 0.35, 0.4 * hop)
      this.board.rotation.set(-t * 4, t * 3, t * 2)
      this.board.position.set(1.1 * hop, Math.max(0, Math.sin(Math.min(t * 1.8, Math.PI))) * 1.9, -0.8 * hop)
    } else {
      this.body.rotation.set(0, 0, 0)
      this.body.position.set(0, 0, 0)
      this.board.rotation.set(0, 0, 0)
      this.board.position.set(0, 0, 0)
    }
  }
}
