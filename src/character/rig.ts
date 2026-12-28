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

/** How quickly he changes his mind about each part. These are intentions, so none overshoot: his real weight sees to that. */
const FEEL: Record<string, [number, number]> = {
  hips: [1.5, 1], hipFront: [1.5, 1], hipUp: [1.5, 1], chestFront: [1.4, 1], chestUp: [1.4, 1], look: [1.7, 1],
  handL: [1.3, 1], handR: [1.25, 1], footL: [2.2, 1], footR: [2.2, 1], smile: [0.5, 1],
}
type Moving = number | Moving[] | { [k: string]: Moving }

/** Eases one intention into the next. */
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

/** How firmly each hand and foot has hold of something. */
export type Held = Record<'Left' | 'Right' | 'LeftFoot' | 'RightFoot', number>
/** How far a foot folds up towards the shin with weight on it, in radians. */
const ANKLE = 0.55
/** How far an upper arm rolls about its own length, either way. */
const ROLL = 0.75
/** How far behind his chest a hand goes, as a share of the arm's reach. */
const BEHIND = 0.42
/** How far the foot is turned from the shin about the ankle's own hinge, as the two parts of a half angle. */
const sagittal = (shin: THREE.Quaternion, foot: THREE.Quaternion): [number, number] => {
  const q = shin.clone().invert().multiply(foot)
  return q.w < 0 ? [-q.x, -q.w] : [q.x, q.w]
}


export class Rig {
  private rest: Record<string, THREE.Vector3> = {}
  private pos: Record<string, THREE.Vector3> = {}
  private rot: Record<string, THREE.Quaternion> = {}
  private bones: Record<string, THREE.Object3D> = {}
  private parent: Record<string, string> = {}
  private hand: Record<string, { fingers: THREE.Vector3; palm: THREE.Vector3; axes: THREE.Vector3[]; tips: THREE.Vector3[] }> = {}
  private sole = [new THREE.Vector3(0, -0.076, -0.05), new THREE.Vector3(0, -0.06, 0.14), new THREE.Vector3(0, -0.055, 0.21)] // heel, ball and toes, from the ankle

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
      this.hand[s] = { fingers: to('Middle').normalize(), palm, axes, tips: ['Middle', 'Index', 'Pinky', 'Thumb'].map((f) => this.rest[`${s}Hand${f}3`].clone().sub(h).multiplyScalar(1.12)) }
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

  /** What he lies, kneels and stands on: its height at a point and where it ends, or undefined where there is nothing. */
  ground: ((x: number, z: number) => { top: number; rail: number } | undefined) | undefined
  /** Moves a joint of this thickness out of the board: up onto the deck, or out round the rail if that is nearer. */
  private clear(p: THREE.Vector3, thick: number) {
    const g = this.ground?.(p.x, p.z)
    if (!g) return p
    const up = g.top + thick - p.y
    const out = g.rail + thick - Math.abs(p.x)
    if (up <= 0 || up > 0.5) return p
    if (up > out) p.x += Math.sign(p.x) * out
    else p.y += up
    return p
  }

  /** The same for the far end of a bone, which can only swing: it stays as long as it is. */
  private swing(from: THREE.Vector3, p: THREE.Vector3, thick: number) {
    if (!this.ground) return p
    const long = p.distanceTo(from)
    for (let i = 0; i < 5; i++) this.clear(p, thick).sub(from).setLength(long).add(from)
    return p
  }

  /** Turns a hand or foot about its joint until none of these points on it are in the board. */
  private level(q: THREE.Quaternion, at: THREE.Vector3, points: THREE.Vector3[], thick: number) {
    if (!this.ground) return q
    for (const p of [...points, ...points]) {
      const from = p.clone().applyQuaternion(q)
      const to = this.swing(at, from.clone().add(at), thick).sub(at)
      if (to.distanceToSquared(from) > 1e-8) q.premultiply(new THREE.Quaternion().setFromUnitVectors(from.normalize(), to.normalize()))
    }
    return q
  }

  private limb(upper: string, lower: string, end: string, target: THREE.Vector3, pole: THREE.Vector3, restPole: THREE.Vector3, thick: number, endThick: number) {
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
    const joint = this.swing(from, from.clone().addScaledVector(dir, a * cos).addScaledVector(side, a * Math.sqrt(1 - cos * cos)), thick)
    const tip = from.clone().addScaledVector(dir, dist)
    // Both bones turn about the same hinge, however far the joint is folded.
    const hinge = dir.clone().cross(side)
    const facing = (along: THREE.Vector3) => hinge.clone().cross(along)
    const thigh = joint.clone().sub(from)
    this.place(upper, align(d1, restPole, thigh, facing(thigh)))
    // Aim from where the joint really is, at somewhere the end is really free to be.
    const knee = this.pos[lower]
    const shin = tip.sub(joint)
    this.place(lower, align(d2, restPole, shin, facing(shin)))
    const end2 = d2.clone().applyQuaternion(this.rot[lower]).add(knee)
    const free = this.swing(knee, end2.clone(), endThick)
    if (free.distanceToSquared(end2) > 1e-8) this.rot[lower].premultiply(new THREE.Quaternion().setFromUnitVectors(end2.sub(knee).normalize(), free.sub(knee).normalize()))
  }

  /** Works a pose out, and draws it. */
  apply(pose: Pose) {
    this.solve(pose)
    this.write()
  }

  /** Which way every bone would face in a pose, and where every joint would be. */
  solve(pose: Pose) {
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
      const target = this.clear(v(h.pos), 0.032)
      // Let the collarbone reach towards the hand a little.
      this.place(`${s}Shoulder`, chest)
      const reach = target.clone().sub(pos[`${s}Shoulder`]).normalize()
      const restReach = this.rest[`${s}Arm`].clone().sub(this.rest[`${s}Shoulder`]).normalize().applyQuaternion(chest)
      const lift = new THREE.Quaternion().setFromUnitVectors(restReach, reach)
      this.place(`${s}Shoulder`, new THREE.Quaternion().slerp(lift, 0.2).multiply(chest))
      {
        // Nor does an arm go far behind the chest.
        const from = pos[`${s}Shoulder`].clone().add(this.rest[`${s}Arm`].clone().sub(this.rest[`${s}Shoulder`]).applyQuaternion(rot[`${s}Shoulder`]))
        const d = target.clone().sub(from)
        const long = d.length()
        const back = v(pose.chestFront)
        const up = v(pose.chestUp).normalize()
        back.addScaledVector(up, -back.dot(up)).normalize()
        const over = -d.dot(back) - BEHIND * long
        if (over > 0) {
          const flat = d.clone().addScaledVector(back, -d.dot(back)).setLength(long * Math.sqrt(1 - BEHIND * BEHIND))
          target.copy(from).add(flat).addScaledVector(back, -BEHIND * long)
        }
      }
      const elbow = v(h.elbow)
      for (let i = 0; i < 3; i++) {
        this.limb(`${s}Arm`, `${s}ForeArm`, `${s}Hand`, target, elbow, new THREE.Vector3(0, 0, -1), 0.045, 0.032)
        // An upper arm only rolls so far in its socket. Past that the elbow has to point somewhere easier.
        const rest = this.rest[`${s}ForeArm`].clone().sub(this.rest[`${s}Arm`]).normalize()
        const q = chest.clone().invert().multiply(rot[`${s}Arm`])
        const roll = 2 * Math.atan2(q.x * rest.x + q.y * rest.y + q.z * rest.z, q.w)
        const over = Math.atan2(Math.sin(roll), Math.cos(roll))
        const excess = over - Math.max(-ROLL, Math.min(ROLL, over))
        if (Math.abs(excess) < 0.03) break
        elbow.applyAxisAngle(target.clone().sub(pos[`${s}Arm`]).normalize(), -excess)
      }

      const rest = this.hand[s]
      // Fingers lie along the deck rather than poke through it.
      this.place(`${s}Hand`, rot[`${s}ForeArm`])
      const hand = this.level(align(rest.fingers, rest.palm, v(h.fingers), v(h.palm)), pos[`${s}Hand`], rest.tips, 0.014)
      // Share the wrist twist with the forearm so the skin does not pinch.
      const fore = rot[`${s}ForeArm`]
      const axis = pos[`${s}ForeArm`].clone().negate().add(target).normalize()
      const rel = hand.clone().multiply(fore.clone().invert())
      const twist = 2 * Math.atan2(rel.x * axis.x + rel.y * axis.y + rel.z * axis.z, rel.w)
      const wrapped = Math.atan2(Math.sin(twist), Math.cos(twist))
      this.plain[s].copy(fore)
      fore.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, wrapped * 0.5))
      this.place(`${s}Hand`, hand)
      this.fingers(s, h.curl)

      const ankle = this.clear(v(f.pos), 0.07)
      const want = align(UP, FRONT, v(f.sole), v(f.toes))
      const foot = want.clone()
      const ball = this.rest[`${s}ToeBase`].clone().sub(this.rest[`${s}Foot`])
      for (let i = 0; i < 3; i++) {
        this.limb(`${s}UpLeg`, `${s}Leg`, `${s}Foot`, ankle, v(f.knee), FRONT, 0.1, 0.07)
        // An ankle folds only so far. After that the heel comes up and he is on the ball of his foot.
        const fold = 2 * Math.atan2(...sagittal(rot[`${s}Leg`], foot))
        if (fold > -ANKLE) break
        const up = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.min(-ANKLE - fold, 0.9))
        const on = ankle.clone().add(ball.clone().applyQuaternion(foot))
        foot.multiply(up)
        ankle.copy(on).sub(ball.clone().applyQuaternion(foot))
      }
      this.place(`${s}Foot`, rot[`${s}Leg`]) // finds out where the ankle is now
      if (foot.angleTo(want) < 0.01) foot.copy(this.level(foot, pos[`${s}Foot`], this.sole, 0.02))
      this.place(`${s}Foot`, foot)
      this.place(`${s}ToeBase`, foot)
    }
  }
  /** Forearms before the wrist's twist is shared with them. */
  readonly plain: Record<string, THREE.Quaternion> = { Left: new THREE.Quaternion(), Right: new THREE.Quaternion() }

  private fingers(s: string, curl: readonly number[]) {
    FINGERS.forEach((name, i) => {
      const [k1, k2, k3] = i === 0 ? [0.35, 0.7, 0.8] : [1.35, 1.6, 1.0]
      ;[k1, k2, k3].forEach((k, j) => {
        const bone = `${s}Hand${name}${j + 1}`
        const q = new THREE.Quaternion().setFromAxisAngle(this.hand[s].axes[i], curl[i] * k)
        this.place(bone, this.rot[this.parent[bone]].clone().multiply(q))
      })
    })
  }

  /** Draws his real body: where its hips are, and which way each part of it faces. Bones it has no part for share the bend. */
  drive(hips: THREE.Vector3, turns: (bone: string) => THREE.Quaternion, curls: { Left: readonly number[]; Right: readonly number[] }, held: Held) {
    this.follow(hips, turns, held)
    for (const s of ['Left', 'Right'] as const) this.fingers(s, curls[s])
    this.write()
  }

  private follow(hips: THREE.Vector3, turns: (bone: string) => THREE.Quaternion, held: Held) {
    const q = turns
    this.pos.Hips.copy(hips)
    this.rot.Hips.copy(q('Hips'))
    const waist = q('Spine')
    const chest = q('Spine2')
    const head = q('Head')
    this.place('Spine', waist)
    this.place('Spine1', waist.clone().slerp(chest, 0.5))
    this.place('Spine2', chest)
    this.place('Neck', chest.clone().slerp(head, 0.45))
    this.place('Head', head)
    for (const s of ['Left', 'Right'] as const) {
      const arm = q(`${s}Arm`)
      const fore = q(`${s}ForeArm`)
      const hand = q(`${s}Hand`)
      // Shoulder blades swing with the arm, except when the hand has hold of something.
      this.place(`${s}Shoulder`, chest)
      const at = (b: string) => this.rest[s + b]
      const was = at('Arm').clone().sub(at('Shoulder')).normalize().applyQuaternion(chest)
      const reach = at('ForeArm').clone().sub(at('Arm')).normalize().applyQuaternion(arm)
      this.rot[`${s}Shoulder`].premultiply(new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(was, reach), 0.2 * (1 - held[s])))
      this.place(`${s}Arm`, arm)
      // The twist of the wrist runs up the forearm, as it does in a real one.
      const axis = at('Hand').clone().sub(at('ForeArm')).normalize().applyQuaternion(fore)
      const rel = hand.clone().multiply(fore.clone().invert())
      const twist = 2 * Math.atan2(rel.x * axis.x + rel.y * axis.y + rel.z * axis.z, rel.w)
      this.place(`${s}ForeArm`, fore.clone().premultiply(new THREE.Quaternion().setFromAxisAngle(axis, Math.atan2(Math.sin(twist), Math.cos(twist)) * 0.5)))
      this.place(`${s}Hand`, hand)
      for (const b of ['UpLeg', 'Leg', 'Foot']) this.place(s + b, q(s + b))
      // Toes stay flat under a lifted heel.
      const foot = this.rot[`${s}Foot`]
      const down = Math.asin(Math.max(-1, Math.min(1, -FRONT.clone().applyQuaternion(foot).y)))
      const bend = held[`${s}Foot`] * Math.max(0, Math.min(down, 0.9))
      this.place(`${s}ToeBase`, foot.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -bend)))
    }
  }

  /** How his real body is holding itself, put as a pose, so that whatever he does next can start from there. */
  read(hips: THREE.Vector3, turns: (bone: string) => THREE.Quaternion): Pose {
    this.follow(hips, turns, { Left: 1, Right: 1, LeftFoot: 0, RightFoot: 0 })
    const { pos, rot } = this
    const to = (d: THREE.Vector3, b: string) => d.clone().applyQuaternion(rot[b]).toArray() as V3
    const pole = (a: string, b: string, c: string, or: V3): V3 => {
      const side = pos[b].clone().addScaledVector(pos[a].clone().add(pos[c]), -0.5)
      return side.length() > 0.03 ? (side.normalize().toArray() as V3) : or
    }
    const hand = (s: 'Left' | 'Right'): Hand => ({
      pos: pos[`${s}Hand`].toArray() as V3, elbow: pole(`${s}Arm`, `${s}ForeArm`, `${s}Hand`, to(new THREE.Vector3(0, 0, -1), 'Spine2')),
      fingers: to(this.hand[s].fingers, `${s}Hand`), palm: to(this.hand[s].palm, `${s}Hand`), curl: [0.25, 0.22, 0.28, 0.34, 0.38],
    })
    const foot = (s: 'Left' | 'Right'): Foot => ({ pos: pos[`${s}Foot`].toArray() as V3, knee: pole(`${s}UpLeg`, `${s}Leg`, `${s}Foot`, to(FRONT, 'Hips')), toes: to(FRONT, `${s}Foot`), sole: to(UP, `${s}Foot`) })
    return {
      hips: pos.Hips.toArray() as V3, hipFront: to(FRONT, 'Hips'), hipUp: to(UP, 'Hips'), chestFront: to(FRONT, 'Spine2'), chestUp: to(UP, 'Spine2'), look: to(FRONT, 'Head'),
      handL: hand('Left'), handR: hand('Right'), footL: foot('Left'), footR: foot('Right'), smile: 0,
    }
  }

  private write() {
    const { rot, pos } = this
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
