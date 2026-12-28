import type { Vec3 } from '../core/math.ts'

/** Rotations as [x, y, z, w]; joint angles as rotation vectors: an axis times how far round it, in radians. */
export type Quat = { x: number; y: number; z: number; w: number }

/**
 * One rigid piece of the surfer. Named after the bone that is drawn from it, and measured on his skeleton standing at rest:
 * where its joint is, where its flesh runs from and to, how thick and how heavy it is.
 */
export type Part = {
  bone: string
  parent: string | undefined
  joint: Vec3
  from: Vec3
  to: Vec3
  radius: number
  mass: number
  /** How far the joint bends, from rest: about x (forwards and back), y (twist) and z (sideways). */
  least: Vec3
  most: Vec3
  strength: number // newton metres
}

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
const part = (bone: string, parent: string | undefined, joint: Vec3, from: Vec3, to: Vec3, radius: number, mass: number, least: Vec3, most: Vec3, strength: number): Part =>
  ({ bone, parent, joint, from, to, radius, mass, least, most, strength })

const flip = (p: Vec3) => v(-p.x, p.y, p.z)
const limbs = (s: 'Left' | 'Right') => {
  // Written for his left side. The right is its mirror image, which turns twist and sideways angles round.
  const all = [
    part('Arm', 'Spine2', v(0.209, 1.5, 0.02), v(0.235, 1.47, 0.02), v(0.385, 1.3, 0.02), 0.045, 2.1, v(-2.7, -1.25, -0.8), v(1.1, 1.25, 2.0), 60),
    part('ForeArm', 'Arm', v(0.395, 1.291, 0.02), v(0.41, 1.277, 0.04), v(0.525, 1.167, 0.205), 0.037, 1.3, v(0, 0, 0), v(0, 0, 0), 40),
    part('Hand', 'ForeArm', v(0.537, 1.155, 0.223), v(0.55, 1.135, 0.25), v(0.595, 1.06, 0.345), 0.03, 0.5, v(-0.8, -0.8, -1.5), v(0.8, 0.8, 1.5), 12),
    part('UpLeg', 'Hips', v(0.113, 1.012, -0.004), v(0.118, 0.94, 0), v(0.15, 0.58, 0.027), 0.073, 8, v(-2.45, -0.75, -0.45), v(0.45, 0.75, 1.0), 170),
    part('Leg', 'UpLeg', v(0.152, 0.538, 0.03), v(0.156, 0.5, 0.028), v(0.2, 0.13, 0.014), 0.05, 3.6, v(-0.03, -0.6, -0.08), v(2.5, 0.6, 0.08), 170),
    part('Foot', 'Leg', v(0.207, 0.077, 0.014), v(0.206, 0.05, 0.0), v(0.203, 0.035, 0.18), 0.036, 1.1, v(-0.65, -0.5, -0.6), v(1.25, 0.5, 0.6), 90),
  ]
  return all.map((p) => ({
    ...p, bone: s + p.bone, parent: p.parent === 'Spine2' || p.parent === 'Hips' ? p.parent : s + p.parent,
    ...(s === 'Left' ? {} : {
      joint: flip(p.joint), from: flip(p.from), to: flip(p.to),
      least: v(p.least.x, -p.most.y, -p.most.z), most: v(p.most.x, -p.least.y, -p.least.z),
    }),
  }))
}

/** Seventy-six kilos in sixteen pieces, each after the one it hangs from. */
export const BODY: Part[] = [
  part('Hips', undefined, v(-0.002, 1.06, 0.013), v(-0.06, 1.02, 0), v(0.06, 1.02, 0), 0.105, 11, v(0, 0, 0), v(0, 0, 0), 0),
  part('Spine', 'Hips', v(0, 1.163, 0.028), v(-0.045, 1.21, 0.01), v(0.045, 1.21, 0.01), 0.1, 9, v(-0.3, -0.45, -0.35), v(0.6, 0.45, 0.35), 200),
  part('Spine2', 'Spine', v(0, 1.381, -0.048), v(-0.075, 1.42, 0), v(0.075, 1.42, 0), 0.125, 18, v(-0.3, -0.45, -0.35), v(0.6, 0.45, 0.35), 200),
  part('Head', 'Spine2', v(0, 1.608, 0.014), v(0, 1.71, 0.02), v(0, 1.76, 0.035), 0.09, 5.5, v(-1.15, -1.2, -0.7), v(0.9, 1.2, 0.7), 40),
  ...limbs('Left'), ...limbs('Right'),
]

/** Elbows are hinges set at an angle: the axis they bend about, on his left arm. Already bent a little at rest. */
export const ELBOW = { axis: v(-0.745, -0.664, 0.077), least: -0.72, most: 1.75 }

/** The same body on somebody else's skeleton: where each of his joints is at rest, by bone. */
export function bodyFor(rest: (bone: string) => Vec3 | undefined): Part[] {
  const hips = rest('Hips')
  const k = hips ? hips.y / 1.061 : 1
  const joints = new Map<string, Vec3>()
  return BODY.map((p) => {
    const joint = rest(p.bone === 'Head' ? 'Neck' : p.bone) ?? p.joint
    joints.set(p.bone, joint)
    const shift = (e: Vec3) => v(joint.x + (e.x - p.joint.x) * k, joint.y + (e.y - p.joint.y) * k, joint.z + (e.z - p.joint.z) * k)
    return { ...p, joint: v(joint.x, joint.y, joint.z), from: shift(p.from), to: shift(p.to), mass: p.mass * k ** 2.5, strength: p.strength * k ** 2 }
  })
}

// ---- what his muscles are trying to do, as joint angles ----

type Angles = Record<string, Vec3>
const bend = (a: number) => v(ELBOW.axis.x * a, ELBOW.axis.y * a, ELBOW.axis.z * a)
const both = (left: Angles): Angles => Object.fromEntries(Object.entries(left).flatMap(([k, a]) => [['Left' + k, a], ['Right' + k, v(a.x, -a.y, -a.z)]]))

/** Losing it: arms fly out for balance, knees give. */
export const BRACE: Angles = {
  Spine: v(0.15, 0, 0), Spine2: v(0.12, 0, 0), Head: v(-0.1, 0, 0),
  ...both({ Arm: v(-0.5, 0, 0.95), ForeArm: bend(-0.25), Hand: v(0, 0, 0), UpLeg: v(-0.7, 0, 0.25), Leg: v(0.85, 0, 0), Foot: v(-0.1, 0, 0) }),
}
/** Going down face first: hands out ahead to meet the water, head back. */
export const REACH: Angles = {
  Spine: v(-0.05, 0, 0), Spine2: v(-0.05, 0, 0), Head: v(-0.35, 0, 0),
  ...both({ Arm: v(-1.75, 0, 0.35), ForeArm: bend(0.35), Hand: v(-0.4, 0, 0), UpLeg: v(-0.35, 0, 0.12), Leg: v(0.7, 0, 0), Foot: v(0.3, 0, 0) }),
}
/** Going down backwards: chin on his chest, folded at the hips, arms out and forward. */
export const SITBACK: Angles = {
  Spine: v(0.35, 0, 0), Spine2: v(0.3, 0, 0), Head: v(0.45, 0, 0),
  ...both({ Arm: v(-0.95, 0, 0.75), ForeArm: bend(0.35), Hand: v(0, 0, 0), UpLeg: v(-1.05, 0, 0.18), Leg: v(0.9, 0, 0), Foot: v(-0.05, 0, 0) }),
}
/** Head up in the water beside his board: legs turning over, arms sculling. */
export function tread(t: number): Angles {
  const a = Math.sin(t * 4)
  const k = Math.sin(t * 5.5) * 0.35
  const l = both({ Arm: v(-0.75 - 0.15 * a, 0.3 * a, 0.75), ForeArm: bend(0.55), Hand: v(0, 0, 0), UpLeg: v(-0.65 - k, 0, 0.25), Leg: v(1.0 + k, 0, 0), Foot: v(0.4, 0, 0) })
  const r = both({ Arm: v(-0.75 + 0.15 * a, -0.3 * a, 0.75), ForeArm: bend(0.55), Hand: v(0, 0, 0), UpLeg: v(-0.65 + k, 0, 0.25), Leg: v(1.0 - k, 0, 0), Foot: v(0.4, 0, 0) })
  for (const n in r) if (n.startsWith('Right')) l[n] = r[n]
  return { Spine: v(0.05, 0, 0), Spine2: v(0, 0, 0), Head: v(-0.15, 0, 0), ...l }
}
/** Under the white water: curled up, arms round his head, as every surfer is taught. */
export const COVER: Angles = {
  Spine: v(0.4, 0, 0), Spine2: v(0.4, 0, 0), Head: v(0.45, 0, 0),
  ...both({ Arm: v(-2.0, 0.3, 0.2), ForeArm: bend(1.45), Hand: v(0, 0, 0), UpLeg: v(-1.25, 0, 0.12), Leg: v(1.5, 0, 0), Foot: v(0.3, 0, 0) }),
}
/** Swimming for the light: arms reach and pull in turn, legs kick. */
export function swim(t: number): Angles {
  const a = Math.sin(t * 5)
  const arm = (k: number) => v(-1.7 - 0.8 * k, 0, 0.45 - 0.25 * k)
  const k = Math.sin(t * 9) * 0.45
  const l = both({ Arm: arm(a), ForeArm: bend(0.35 - 0.5 * a), Hand: v(0, 0, 0), UpLeg: v(-0.2 - k, 0, 0.06), Leg: v(0.4 + k * 0.6, 0, 0), Foot: v(0.7, 0, 0) })
  const r = both({ Arm: arm(-a), ForeArm: bend(0.35 + 0.5 * a), Hand: v(0, 0, 0), UpLeg: v(-0.2 + k, 0, 0.06), Leg: v(0.4 - k * 0.6, 0, 0), Foot: v(0.7, 0, 0) })
  for (const n in r) if (n.startsWith('Right')) l[n] = r[n]
  return { Spine: v(-0.05, 0.15 * a, 0), Spine2: v(-0.12, 0.15 * a, 0), Head: v(-0.5, 0, 0), ...l }
}

// ---- rotations ----

export const mul = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
})
export const conj = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w })
export function turn(p: Vec3, q: Quat): Vec3 {
  const cx = q.y * p.z - q.z * p.y + q.w * p.x
  const cy = q.z * p.x - q.x * p.z + q.w * p.y
  const cz = q.x * p.y - q.y * p.x + q.w * p.z
  return { x: p.x + 2 * (q.y * cz - q.z * cy), y: p.y + 2 * (q.z * cx - q.x * cz), z: p.z + 2 * (q.x * cy - q.y * cx) }
}
export function toVector(q: Quat): Vec3 {
  const s = q.w < 0 ? -1 : 1
  const n = Math.hypot(q.x, q.y, q.z)
  const k = n < 1e-7 ? 2 * s : (2 * s * Math.atan2(n, Math.abs(q.w))) / n
  return { x: q.x * k, y: q.y * k, z: q.z * k }
}
export function fromVector(r: Vec3): Quat {
  const a = Math.hypot(r.x, r.y, r.z)
  const k = a < 1e-7 ? 0.5 : Math.sin(a / 2) / a
  return { x: r.x * k, y: r.y * k, z: r.z * k, w: Math.cos(a / 2) }
}
