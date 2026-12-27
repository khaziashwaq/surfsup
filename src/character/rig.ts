import * as THREE from 'three'

// Poses are written in board space: y up, z towards the nose, +x the rider's left.
// Every bone rests unrotated, so solving a pose means finding world rotations.

export type V3 = [number, number, number]
export type Hand = {
  pos: V3 // wrist
  elbow: V3 // direction the elbow points
  fingers: V3 // direction the fingers point
  palm: V3 // direction the palm faces
  curl: [number, number, number, number, number] // thumb, index, middle, ring, pinky: 0 straight, 1 fist
}
export type Foot = { pos: V3; knee: V3; toes: V3; sole: V3 } // sole: "up" out of the top of the foot
export type Pose = {
  hips: V3
  hipFront: V3
  hipUp: V3
  chestFront: V3
  chestUp: V3
  look: V3
  handL: Hand
  handR: Hand
  footL: Foot
  footR: Foot
  smile: number
}

export function mix<T>(a: T, b: T, t: number): T {
  if (typeof a === 'number') return (a + ((b as number) - a) * t) as T
  if (Array.isArray(a)) return a.map((v, i) => mix(v, (b as unknown[])[i], t)) as T
  const out: Record<string, unknown> = {}
  for (const k in a) out[k] = mix(a[k], b[k], t)
  return out as T
}

/** How quickly each part answers, and how much it overshoots: hips lead, chest follows, hands trail. */
const FEEL: Record<string, [number, number]> = {
  hips: [1.15, 0.85], hipFront: [1.1, 0.9], hipUp: [1.1, 0.85], chestFront: [0.95, 0.75], chestUp: [0.95, 0.75], look: [1.3, 1],
  handL: [0.8, 0.62], handR: [0.72, 0.58], footL: [2.2, 1], footR: [2.2, 1], smile: [0.5, 1],
}
type Moving = number | Moving[] | { [k: string]: Moving }

/** Moves a pose towards its target on springs, so the body carries weight instead of sliding between shapes. */
export class Springs {
  private v: Moving | undefined
  step(pose: Pose, target: Pose, dt: number, rate: number): Pose {
    this.v ??= still(pose as unknown as Moving)
    const n = Math.max(1, Math.ceil(dt * rate * 5))
    for (let i = 0; i < n; i++) {
      const out: Record<string, unknown> = {}
      const v = this.v as Record<string, Moving>
      for (const k in pose) {
        const [f, z] = FEEL[k]
        const [x, vel] = spring((pose as never)[k], v[k], (target as never)[k], dt / n, rate * f, z)
        out[k] = x
        v[k] = vel
      }
      pose = out as Pose
    }
    return pose
  }
}
const still = (a: Moving): Moving =>
  typeof a === 'number' ? 0 : Array.isArray(a) ? a.map(still) : Object.fromEntries(Object.entries(a).map(([k, b]) => [k, still(b)]))
function spring(x: Moving, v: Moving, to: Moving, dt: number, w: number, z: number): [Moving, Moving] {
  if (typeof x === 'number') {
    const vel = ((v as number) + w * w * ((to as number) - x) * dt) / (1 + 2 * z * w * dt)
    return [x + vel * dt, vel]
  }
  const pairs = Object.keys(x).map((k) => [k, spring((x as never)[k], (v as never)[k], (to as never)[k], dt, w, z)] as const)
  if (Array.isArray(x)) return [pairs.map(([, p]) => p[0]), pairs.map(([, p]) => p[1])]
  return [Object.fromEntries(pairs.map(([k, p]) => [k, p[0]])), Object.fromEntries(pairs.map(([k, p]) => [k, p[1]]))]
}

const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']
const v = (a: V3) => new THREE.Vector3(...a)

/** Rotation taking the frame (dir, hint) onto (dir2, hint2). */
const mA = new THREE.Matrix4()
const mB = new THREE.Matrix4()
const X = new THREE.Vector3()
const Y = new THREE.Vector3()
const Z = new THREE.Vector3()
function basis(m: THREE.Matrix4, dir: THREE.Vector3, hint: THREE.Vector3) {
  Y.copy(dir).normalize()
  X.crossVectors(Y, hint).normalize()
  Z.crossVectors(X, Y)
  return m.makeBasis(X, Y, Z)
}
function align(dir: THREE.Vector3, hint: THREE.Vector3, dir2: THREE.Vector3, hint2: THREE.Vector3) {
  basis(mA, dir, hint)
  basis(mB, dir2, hint2)
  return new THREE.Quaternion().setFromRotationMatrix(mB.multiply(mA.transpose()))
}

const UP = new THREE.Vector3(0, 1, 0)
const FRONT = new THREE.Vector3(0, 0, 1)

export class Rig {
  private rest: Record<string, THREE.Vector3> = {}
  private pos: Record<string, THREE.Vector3> = {}
  private rot: Record<string, THREE.Quaternion> = {}
  private bones: Record<string, THREE.Object3D> = {}
  private parent: Record<string, string> = {}
  private hand: Record<string, { fingers: THREE.Vector3; palm: THREE.Vector3; axes: THREE.Vector3[] }> = {}

  constructor(root: THREE.Object3D) {
    root.updateWorldMatrix(true, true)
    const inv = root.matrixWorld.clone().invert()
    root.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return
      this.bones[o.name] = o
      this.rest[o.name] = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld).applyMatrix4(inv)
      this.pos[o.name] = this.rest[o.name].clone()
      this.rot[o.name] = new THREE.Quaternion()
      if ((o.parent as THREE.Bone).isBone) this.parent[o.name] = o.parent!.name
    })
    for (const s of ['Left', 'Right']) {
      const h = this.rest[`${s}Hand`]
      const to = (n: string) => this.rest[`${s}Hand${n}1`].clone().sub(h)
      const palm = to('Index').cross(to('Pinky')).normalize()
      if (s === 'Left') palm.negate()
      const axes = FINGERS.map((f) => {
        const d = this.rest[`${s}Hand${f}3`].clone().sub(this.rest[`${s}Hand${f}1`]).normalize()
        return d.cross(palm).normalize()
      })
      this.hand[s] = { fingers: to('Middle').normalize(), palm, axes }
    }
  }

  /** World-space (rig root space) position of a bone after the last pose. */
  position(name: string) {
    return this.pos[name]
  }
  rotation(name: string) {
    return this.rot[name]
  }
  restPosition(name: string) {
    return this.rest[name]
  }

  private place(name: string, q: THREE.Quaternion) {
    const p = this.parent[name]
    if (p) this.pos[name].copy(this.rest[name]).sub(this.rest[p]).applyQuaternion(this.rot[p]).add(this.pos[p])
    this.rot[name].copy(q)
  }

  private limb(upper: string, lower: string, end: string, target: THREE.Vector3, pole: THREE.Vector3, restPole: THREE.Vector3) {
    const p = this.parent[upper]
    this.place(upper, this.rot[p])
    const from = this.pos[upper]
    const d1 = this.rest[lower].clone().sub(this.rest[upper])
    const d2 = this.rest[end].clone().sub(this.rest[lower])
    const a = d1.length()
    const b = d2.length()
    const dir = target.clone().sub(from)
    const dist = THREE.MathUtils.clamp(dir.length(), Math.abs(a - b) + 0.02, (a + b) * 0.995)
    dir.normalize()
    const side = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize()
    const cos = THREE.MathUtils.clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1)
    const joint = from.clone().addScaledVector(dir, a * cos).addScaledVector(side, a * Math.sqrt(1 - cos * cos))
    const tip = from.clone().addScaledVector(dir, dist)
    this.place(upper, align(d1, restPole, joint.clone().sub(from), side))
    this.place(lower, align(d2, restPole, tip.sub(joint), side))
  }

  apply(pose: Pose) {
    const { rot, pos } = this
    pos.Hips.set(...pose.hips)
    const hips = align(UP, FRONT, v(pose.hipUp), v(pose.hipFront))
    const chest = align(UP, FRONT, v(pose.chestUp), v(pose.chestFront))
    rot.Hips.copy(hips)
    this.place('Spine', hips.clone().slerp(chest, 0.3))
    this.place('Spine1', hips.clone().slerp(chest, 0.65))
    this.place('Spine2', chest)
    const headUp = v(pose.chestUp).normalize().lerp(UP, 0.7)
    // A neck only turns so far.
    const look = v(pose.look).normalize()
    const front = v(pose.chestFront).normalize()
    const angle = look.angleTo(front)
    if (angle > 1.25) look.lerp(front, 1 - 1.25 / angle).normalize()
    const head = align(UP, FRONT, headUp.addScaledVector(look, -headUp.dot(look)), look)
    this.place('Neck', chest.clone().slerp(head, 0.45))
    this.place('Head', head)

    for (const [s, h, f] of [['Left', pose.handL, pose.footL], ['Right', pose.handR, pose.footR]] as const) {
      const target = v(h.pos)
      // Let the collarbone reach towards the hand a little.
      this.place(`${s}Shoulder`, chest)
      const reach = target.clone().sub(pos[`${s}Shoulder`]).normalize()
      const restReach = this.rest[`${s}Arm`].clone().sub(this.rest[`${s}Shoulder`]).normalize().applyQuaternion(chest)
      const lift = new THREE.Quaternion().setFromUnitVectors(restReach, reach)
      this.place(`${s}Shoulder`, new THREE.Quaternion().slerp(lift, 0.2).multiply(chest))
      this.limb(`${s}Arm`, `${s}ForeArm`, `${s}Hand`, target, v(h.elbow), new THREE.Vector3(0, 0, -1))

      const rest = this.hand[s]
      const hand = align(rest.fingers, rest.palm, v(h.fingers), v(h.palm))
      // Share the wrist twist with the forearm so the skin does not pinch.
      const fore = rot[`${s}ForeArm`]
      const axis = pos[`${s}ForeArm`].clone().negate().add(target).normalize()
      const rel = hand.clone().multiply(fore.clone().invert())
      const twist = 2 * Math.atan2(rel.x * axis.x + rel.y * axis.y + rel.z * axis.z, rel.w)
      const wrapped = Math.atan2(Math.sin(twist), Math.cos(twist))
      fore.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, wrapped * 0.5))
      this.place(`${s}Hand`, hand)
      FINGERS.forEach((name, i) => {
        const c = h.curl[i]
        const [k1, k2, k3] = i === 0 ? [0.35, 0.7, 0.8] : [1.35, 1.6, 1.0]
        ;[k1, k2, k3].forEach((k, j) => {
          const bone = `${s}Hand${name}${j + 1}`
          const q = new THREE.Quaternion().setFromAxisAngle(rest.axes[i], c * k)
          this.place(bone, rot[this.parent[bone]].clone().multiply(q))
        })
      })

      this.limb(`${s}UpLeg`, `${s}Leg`, `${s}Foot`, v(f.pos), v(f.knee), FRONT)
      const foot = align(UP, FRONT, v(f.sole), v(f.toes))
      this.place(`${s}Foot`, foot)
      this.place(`${s}ToeBase`, foot)
    }

    for (const name in this.bones) {
      const p = this.parent[name]
      const bone = this.bones[name]
      if (p) bone.quaternion.copy(rot[p]).invert().multiply(rot[name])
      else {
        bone.quaternion.copy(rot[name])
        bone.position.copy(pos[name])
      }
    }
  }
}
