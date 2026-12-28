import { G, type Vec3 } from '../core/math.ts'
import { fromVector, mul, turn, type Quat } from './body.ts'

type Mat = Float64Array // 3x3, row by row
const mat = (): Mat => new Float64Array(9)

/** What a bone is made of, measured with everything standing at rest. */
export type Bone = {
  up: number // index of the bone it hangs from, or -1
  joint: Vec3 // where it is joined on
  centre: Vec3 // its centre of mass
  mass: number
  along: Vec3 // which way it runs, a unit vector
  round: number // moments of inertia about that line, and across it
  across: number
}

export type Link = Bone & {
  arm: Vec3 // from its parent's joint to its own, at rest
  /** Where its joint is, which way it faces, and how both are moving. */
  at: Vec3
  rot: Quat
  v: Vec3
  w: Vec3
  /** The twist its muscles are putting into the joint, in newton metres. Kept for whoever wants to know how hard he is working. */
  effort: number
  // Muscle, for this step: a twist, how much it gives way to acceleration, and the most it can be.
  pull: Vec3
  give: number
  most: number
  // Tendon and bone, which have no such limit, and act along one direction.
  stop: Vec3
  stopAxis: Vec3
  stopGive: number
  // ---- workings ----
  c: Vec3 // centre of mass from the joint, as it is now
  r: Vec3 // from the parent's joint, as it is now
  J: Mat; H: Mat; M: Mat; n: Vec3; f: Vec3 // inertia and load of this bone alone
  Ja: Mat; Ha: Mat; Ma: Mat; na: Vec3; fa: Vec3 // and with everything that hangs from it
  K: Mat
  t: Vec3
  tied: number // how much this pass lets the muscle give
  a: Vec3 // acceleration of the joint
  al: Vec3 // angular acceleration
}

const zero = (): Vec3 => ({ x: 0, y: 0, z: 0 })
const set = (o: Vec3, x: number, y: number, z: number) => { o.x = x; o.y = y; o.z = z }

/**
 * Rigid bones on ball joints, moved by forces and nothing else (Featherstone's articulated-body method). Joints cannot come
 * apart, because they are not something to be corrected: the bones simply have no other way to move. Every spring and drag may
 * say how much it will ease off as the body starts to move, which keeps even very stiff muscles steady at 120 steps a second.
 */
export class Bones {
  readonly links: Link[]
  readonly mass: number

  constructor(bones: Bone[]) {
    this.links = bones.map((b) => {
      const p = b.up < 0 ? b.joint : bones[b.up].joint
      return {
        ...b, arm: { x: b.joint.x - p.x, y: b.joint.y - p.y, z: b.joint.z - p.z }, at: { ...b.joint }, rot: { x: 0, y: 0, z: 0, w: 1 }, v: zero(), w: zero(),
        effort: 0, pull: zero(), give: 0, most: 0, stop: zero(), stopAxis: zero(), stopGive: 0,
        c: zero(), r: zero(), J: mat(), H: mat(), M: mat(), n: zero(), f: zero(), Ja: mat(), Ha: mat(), Ma: mat(), na: zero(), fa: zero(), K: mat(), t: zero(), tied: 0, a: zero(), al: zero(),
      }
    })
    this.mass = bones.reduce((m, b) => m + b.mass, 0)
    this.settle()
  }

  /** Puts every joint where its parent says it is. */
  settle() {
    for (const l of this.links) {
      l.c = turn({ x: l.centre.x - l.joint.x, y: l.centre.y - l.joint.y, z: l.centre.z - l.joint.z }, l.rot)
      if (l.up < 0) continue
      const p = this.links[l.up]
      const r = (l.r = turn(l.arm, p.rot))
      set(l.at, p.at.x + r.x, p.at.y + r.y, p.at.z + r.z)
      set(l.v, p.v.x + p.w.y * r.z - p.w.z * r.y, p.v.y + p.w.z * r.x - p.w.x * r.z, p.v.z + p.w.x * r.y - p.w.y * r.x)
    }
  }

  /** Starts a step: weight and spin only. Forces are added after this. */
  begin() {
    for (const l of this.links) {
      const { c, w, mass: m, J, H, M } = l
      const u = turn(l.along, l.rot)
      const cc = c.x * c.x + c.y * c.y + c.z * c.z
      const d = l.across + m * cc
      const e = l.round - l.across
      J[0] = d + e * u.x * u.x - m * c.x * c.x
      J[4] = d + e * u.y * u.y - m * c.y * c.y
      J[8] = d + e * u.z * u.z - m * c.z * c.z
      J[1] = J[3] = e * u.x * u.y - m * c.x * c.y
      J[2] = J[6] = e * u.x * u.z - m * c.x * c.z
      J[5] = J[7] = e * u.y * u.z - m * c.y * c.z
      H[0] = H[4] = H[8] = 0
      H[1] = -m * c.z; H[2] = m * c.y; H[3] = m * c.z; H[5] = -m * c.x; H[6] = -m * c.y; H[7] = m * c.x
      M.fill(0)
      M[0] = M[4] = M[8] = m
      const lx = J[0] * w.x + J[1] * w.y + J[2] * w.z
      const ly = J[3] * w.x + J[4] * w.y + J[5] * w.z
      const lz = J[6] * w.x + J[7] * w.y + J[8] * w.z
      const wc = w.x * c.x + w.y * c.y + w.z * c.z
      const ww = w.x * w.x + w.y * w.y + w.z * w.z
      set(l.n, w.y * lz - w.z * ly + m * G * -c.z, w.z * lx - w.x * lz, w.x * ly - w.y * lx + m * G * c.x)
      set(l.f, m * (w.x * wc - c.x * ww), m * (w.y * wc - c.y * ww) + m * G, m * (w.z * wc - c.z * ww))
      set(l.pull, 0, 0, 0)
      set(l.stop, 0, 0, 0)
      l.give = l.stopGive = 0
      l.most = Infinity
    }
  }

  /** How fast the point of a bone at `s` from its joint is moving. */
  speed(l: Link, s: Vec3, out: Vec3) {
    const { v, w } = l
    set(out, v.x + w.y * s.z - w.z * s.y, v.y + w.z * s.x - w.x * s.z, v.z + w.x * s.y - w.y * s.x)
    return out
  }

  /** A force on a bone at `s` from its joint. `give` is how much less it is for every m/s² the point gains: a mass. */
  push(l: Link, s: Vec3, x: number, y: number, z: number, give = 0) {
    const { n, f, J, H, M } = l
    f.x -= x; f.y -= y; f.z -= z
    n.x -= s.y * z - s.z * y; n.y -= s.z * x - s.x * z; n.z -= s.x * y - s.y * x
    if (!give) return
    const g = give
    const ss = s.x * s.x + s.y * s.y + s.z * s.z
    J[0] += g * (ss - s.x * s.x); J[4] += g * (ss - s.y * s.y); J[8] += g * (ss - s.z * s.z)
    J[1] -= g * s.x * s.y; J[3] -= g * s.x * s.y; J[2] -= g * s.x * s.z; J[6] -= g * s.x * s.z; J[5] -= g * s.y * s.z; J[7] -= g * s.y * s.z
    H[1] -= g * s.z; H[2] += g * s.y; H[3] += g * s.z; H[5] -= g * s.x; H[6] -= g * s.y; H[7] += g * s.x
    M[0] += g; M[4] += g; M[8] += g
  }

  /** The same, but it pushes and gives only along `d`, a unit vector: a surface, or a taut rope. */
  press(l: Link, s: Vec3, d: Vec3, force: number, give: number) {
    this.push(l, s, d.x * force, d.y * force, d.z * force)
    const { J, H, M } = l
    const q = [s.y * d.z - s.z * d.y, s.z * d.x - s.x * d.z, s.x * d.y - s.y * d.x]
    const e = [d.x, d.y, d.z]
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const k = i * 3 + j
      J[k] += give * q[i] * q[j]
      H[k] += give * q[i] * e[j]
      M[k] += give * e[i] * e[j]
    }
  }

  /** A twist on a bone from outside him. */
  twist(l: Link, x: number, y: number, z: number, give = 0) {
    l.n.x -= x; l.n.y -= y; l.n.z -= z
    l.J[0] += give; l.J[4] += give; l.J[8] += give
  }

  /** Finds how everything accelerates, then moves it. */
  step(dt: number) {
    const { links } = this
    for (const l of links) {
      set(l.t, l.pull.x + l.stop.x, l.pull.y + l.stop.y, l.pull.z + l.stop.z)
      l.tied = l.give
    }
    this.solve()
    // Muscles that would have had to pull harder than they can now give way.
    let weak = false
    for (const l of links) {
      if (l.up < 0) continue
      const p = links[l.up]
      const x = l.pull.x - l.give * (l.al.x - p.al.x)
      const y = l.pull.y - l.give * (l.al.y - p.al.y)
      const z = l.pull.z - l.give * (l.al.z - p.al.z)
      const n = Math.hypot(x, y, z)
      l.effort = Math.min(n, l.most)
      if (n <= l.most) continue
      weak = true
      const k = l.most / n
      set(l.t, l.pull.x * k + l.stop.x, l.pull.y * k + l.stop.y, l.pull.z * k + l.stop.z)
      l.tied = l.give * k // softer all round: a fixed twist would flick back and forth from one step to the next
    }
    if (weak) this.solve()
    // What his whole body's momentum has to be afterwards. Turning in finite steps loses a little of it, which is given back below.
    let px = 0
    let py = 0
    let pz = 0
    for (const { mass: m, v, w, a, al, c } of links) {
      const wc = w.x * c.x + w.y * c.y + w.z * c.z
      const ww = w.x * w.x + w.y * w.y + w.z * w.z
      px += m * (v.x + w.y * c.z - w.z * c.y + dt * (a.x + al.y * c.z - al.z * c.y + w.x * wc - c.x * ww))
      py += m * (v.y + w.z * c.x - w.x * c.z + dt * (a.y + al.z * c.x - al.x * c.z + w.y * wc - c.y * ww))
      pz += m * (v.z + w.x * c.y - w.y * c.x + dt * (a.z + al.x * c.y - al.y * c.x + w.z * wc - c.z * ww))
    }
    for (const l of links) {
      set(l.w, l.w.x + l.al.x * dt, l.w.y + l.al.y * dt, l.w.z + l.al.z * dt)
      const q = mul(fromVector({ x: l.w.x * dt, y: l.w.y * dt, z: l.w.z * dt }), l.rot)
      const k = 1 / Math.hypot(q.x, q.y, q.z, q.w)
      l.rot = { x: q.x * k, y: q.y * k, z: q.z * k, w: q.w * k }
      if (l.up >= 0) continue
      set(l.v, l.v.x + l.a.x * dt, l.v.y + l.a.y * dt, l.v.z + l.a.z * dt)
      set(l.at, l.at.x + l.v.x * dt, l.at.y + l.v.y * dt, l.at.z + l.v.z * dt)
    }
    this.settle()
    for (const { mass: m, v, w, c } of links) {
      px -= m * (v.x + w.y * c.z - w.z * c.y)
      py -= m * (v.y + w.z * c.x - w.x * c.z)
      pz -= m * (v.z + w.x * c.y - w.y * c.x)
    }
    const k = 1 / this.mass
    for (const { v } of links) set(v, v.x + px * k, v.y + py * k, v.z + pz * k)
  }

  private solve() {
    const { links } = this
    for (const l of links) {
      l.Ja.set(l.J); l.Ha.set(l.H); l.Ma.set(l.M)
      set(l.na, l.n.x, l.n.y, l.n.z)
      set(l.fa, l.f.x, l.f.y, l.f.z)
    }
    // From fingertips and toes inwards: what each part weighs and wants, as felt by the one that carries it.
    for (let i = links.length - 1; i > 0; i--) {
      const l = links[i]
      if (l.up < 0) continue
      const p = links[l.up]
      const { Ja: J, Ha: H, Ma: M, na, fa, t, K, stopAxis: s, stopGive: g } = l
      T1.set(J)
      T1[0] += l.tied + g * s.x * s.x; T1[4] += l.tied + g * s.y * s.y; T1[8] += l.tied + g * s.z * s.z
      T1[1] += g * s.x * s.y; T1[3] += g * s.x * s.y; T1[2] += g * s.x * s.z; T1[6] += g * s.x * s.z; T1[5] += g * s.y * s.z; T1[7] += g * s.y * s.z
      invert(T1, K)
      times(J, K, JK)
      timesT(H, K, HK) // Hᵀ K
      times(JK, J, T1)
      times(JK, H, T2)
      times(HK, H, T3)
      for (let k = 0; k < 9; k++) { T1[k] = J[k] - T1[k]; T2[k] = H[k] - T2[k]; T3[k] = M[k] - T3[k] }
      const ex = t.x - na.x
      const ey = t.y - na.y
      const ez = t.z - na.z
      // The joint is carried round by the bone it hangs from.
      const { r } = l
      const { w } = p
      const wr = w.x * r.x + w.y * r.y + w.z * r.z
      const ww = w.x * w.x + w.y * w.y + w.z * w.z
      const cx = w.x * wr - r.x * ww
      const cy = w.y * wr - r.y * ww
      const cz = w.z * wr - r.z * ww
      const nx = na.x + JK[0] * ex + JK[1] * ey + JK[2] * ez + T2[0] * cx + T2[1] * cy + T2[2] * cz
      const ny = na.y + JK[3] * ex + JK[4] * ey + JK[5] * ez + T2[3] * cx + T2[4] * cy + T2[5] * cz
      const nz = na.z + JK[6] * ex + JK[7] * ey + JK[8] * ez + T2[6] * cx + T2[7] * cy + T2[8] * cz
      const fx = fa.x + HK[0] * ex + HK[1] * ey + HK[2] * ez + T3[0] * cx + T3[1] * cy + T3[2] * cz
      const fy = fa.y + HK[3] * ex + HK[4] * ey + HK[5] * ez + T3[3] * cx + T3[4] * cy + T3[5] * cz
      const fz = fa.z + HK[6] * ex + HK[7] * ey + HK[8] * ez + T3[6] * cx + T3[7] * cy + T3[8] * cz
      p.na.x += nx + r.y * fz - r.z * fy
      p.na.y += ny + r.z * fx - r.x * fz
      p.na.z += nz + r.x * fy - r.y * fx
      p.fa.x += fx; p.fa.y += fy; p.fa.z += fz
      // Moved from this joint to the parent's: H' = H + [r]M, J' = J - H[r] + [r]Hᵀ - [r]M[r].
      skewTimes(r, T3, RM)
      timesSkew(T2, r, HR)
      timesSkew(RM, r, RMR)
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
        const k = a * 3 + b
        p.Ja[k] += T1[k] - HR[k] - HR[b * 3 + a] - RMR[k]
        p.Ha[k] += T2[k] + RM[k]
        p.Ma[k] += T3[k]
      }
    }
    // The root is held by nothing.
    const o = links[0]
    {
      const { Ja: J, Ha: H, Ma: M, na, fa } = o
      invert(M, T1)
      times(H, T1, T2) // H M⁻¹
      timesByT(T2, H, T3)
      for (let k = 0; k < 9; k++) T3[k] = J[k] - T3[k]
      invert(T3, JK)
      const bx = -na.x + T2[0] * fa.x + T2[1] * fa.y + T2[2] * fa.z
      const by = -na.y + T2[3] * fa.x + T2[4] * fa.y + T2[5] * fa.z
      const bz = -na.z + T2[6] * fa.x + T2[7] * fa.y + T2[8] * fa.z
      const { al } = o
      set(al, JK[0] * bx + JK[1] * by + JK[2] * bz, JK[3] * bx + JK[4] * by + JK[5] * bz, JK[6] * bx + JK[7] * by + JK[8] * bz)
      const gx = -fa.x - (H[0] * al.x + H[3] * al.y + H[6] * al.z)
      const gy = -fa.y - (H[1] * al.x + H[4] * al.y + H[7] * al.z)
      const gz = -fa.z - (H[2] * al.x + H[5] * al.y + H[8] * al.z)
      set(o.a, T1[0] * gx + T1[1] * gy + T1[2] * gz, T1[3] * gx + T1[4] * gy + T1[5] * gz, T1[6] * gx + T1[7] * gy + T1[8] * gz)
    }
    // And back outwards: how each part moves, given how the one before it does.
    for (let i = 1; i < links.length; i++) {
      const l = links[i]
      const p = links[l.up]
      const { Ja: J, Ha: H, na, t, K, r } = l
      const { w, al: q } = p
      const wr = w.x * r.x + w.y * r.y + w.z * r.z
      const ww = w.x * w.x + w.y * w.y + w.z * w.z
      set(l.a, p.a.x + q.y * r.z - q.z * r.y + w.x * wr - r.x * ww, p.a.y + q.z * r.x - q.x * r.z + w.y * wr - r.y * ww, p.a.z + q.x * r.y - q.y * r.x + w.z * wr - r.z * ww)
      const { a } = l
      const bx = t.x - na.x - (J[0] * q.x + J[1] * q.y + J[2] * q.z) - (H[0] * a.x + H[1] * a.y + H[2] * a.z)
      const by = t.y - na.y - (J[3] * q.x + J[4] * q.y + J[5] * q.z) - (H[3] * a.x + H[4] * a.y + H[5] * a.z)
      const bz = t.z - na.z - (J[6] * q.x + J[7] * q.y + J[8] * q.z) - (H[6] * a.x + H[7] * a.y + H[8] * a.z)
      set(l.al, q.x + K[0] * bx + K[1] * by + K[2] * bz, q.y + K[3] * bx + K[4] * by + K[5] * bz, q.z + K[6] * bx + K[7] * by + K[8] * bz)
    }
  }
}

const T1 = mat(), T2 = mat(), T3 = mat(), JK = mat(), HK = mat(), RM = mat(), HR = mat(), RMR = mat()
function times(a: Mat, b: Mat, o: Mat) {
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) o[i + j] = a[i] * b[j] + a[i + 1] * b[j + 3] + a[i + 2] * b[j + 6]
}
/** aᵀ b */
function timesT(a: Mat, b: Mat, o: Mat) {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = a[i] * b[j] + a[i + 3] * b[j + 3] + a[i + 6] * b[j + 6]
}
/** a bᵀ */
function timesByT(a: Mat, b: Mat, o: Mat) {
  for (let i = 0; i < 9; i += 3) for (let j = 0; j < 3; j++) o[i + j] = a[i] * b[j * 3] + a[i + 1] * b[j * 3 + 1] + a[i + 2] * b[j * 3 + 2]
}
/** [r] m, where [r] v = r × v */
function skewTimes(r: Vec3, m: Mat, o: Mat) {
  for (let j = 0; j < 3; j++) {
    o[j] = r.y * m[6 + j] - r.z * m[3 + j]
    o[3 + j] = r.z * m[j] - r.x * m[6 + j]
    o[6 + j] = r.x * m[3 + j] - r.y * m[j]
  }
}
/** m [r] */
function timesSkew(m: Mat, r: Vec3, o: Mat) {
  for (let i = 0; i < 9; i += 3) {
    o[i] = m[i + 1] * r.z - m[i + 2] * r.y
    o[i + 1] = m[i + 2] * r.x - m[i] * r.z
    o[i + 2] = m[i] * r.y - m[i + 1] * r.x
  }
}
function invert(m: Mat, o: Mat) {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = f * g - d * i
  const C = d * h - e * g
  const k = 1 / (a * A + b * B + c * C)
  o[0] = A * k; o[1] = (c * h - b * i) * k; o[2] = (b * f - c * e) * k
  o[3] = B * k; o[4] = (a * i - c * g) * k; o[5] = (c * d - a * f) * k
  o[6] = C * k; o[7] = (b * g - a * h) * k; o[8] = (a * e - b * d) * k
}
