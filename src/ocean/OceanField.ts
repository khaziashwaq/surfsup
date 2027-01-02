import { G, clamp, lerp, smoothstep, type Vec3 } from '../core/math.ts'
import { sandHeight } from './seabed.ts'
import type { BreakPoint, BreakSpec, OceanSampler, Swell } from './types.ts'

/** Shoaling water: swell gives way to the breaking waves as the bay gets shallow. */
export const SWELL_FADE: [number, number] = [25, 92]
/** Metres of effective depth in the breaking zone. Decides how much water a wave carries with it. */
const SHELF = 3.2
/** How far out a wave first shows as a swell. */
const SPAWN = 200

export type Breaker = { id: number; z: number; peakX: number; size: number; out: number; age: number; fast: number; /** the one they will talk about tonight */ bomb: boolean }
type Layer = { kx: number; kz: number; /** which way it runs */ dx: number; dz: number; w: number; a: number; q: number }

/** Distance along the crest from the breaking edge: positive is open face, negative has broken. */
export function openFace(b: Breaker, x: number) {
  const dx = x - b.peakX
  return Math.sqrt(dx * dx + 4) - 2 - b.out
}

/**
 * The sea as the simulation knows it: layers of Gerstner swell, plus breaking waves.
 * Water is described by where each patch of surface *rests* (a, c) and how far it is carried from there.
 * surfaceGLSL in wavesGLSL.ts is the same maths for the GPU; `npm run check:ocean` compares the two.
 */
export class OceanField implements OceanSampler {
  time = 0
  /** What the day is like: metres added to every wave, how much faster it breaks, and how often a giant turns up. */
  mood = { big: 0, quick: 0, bombs: 0 }
  breakers: Breaker[] = []
  readonly layers: Layer[]
  private nextWave: number
  private inSet = 0
  private ids = 0
  private p: Vec3 = { x: 0, y: 0, z: 0 }
  private rest = { x: 0, z: 0 }
  private readonly cut = { A: 0, L: 1, lean: 0 }

  readonly spec: BreakSpec
  private random: () => number

  constructor(swells: Swell[], spec: BreakSpec, random: () => number = Math.random) {
    this.spec = spec
    this.random = random
    this.layers = swells.map((s) => {
      const k = (Math.PI * 2) / s.length
      return { kx: Math.sin(s.angle) * k, kz: Math.cos(s.angle) * k, dx: Math.sin(s.angle), dz: Math.cos(s.angle), w: Math.sqrt(G * k), a: s.height, q: s.steepness * s.height }
    })
    this.nextWave = spec.gap
  }

  size(b: Breaker) {
    // Out of the deep as a low swell, then standing up as it feels the bottom.
    return b.size * smoothstep(-SPAWN, -SPAWN + 70, b.z) * lerp(0.65, 1, smoothstep(-70, this.spec.breakZ, b.z)) * (1 - smoothstep(this.spec.fadeZ[0], this.spec.fadeZ[1], b.z))
  }

  /** The wave's cross-section at distance d along it. Kept in step with waveSurface() in wavesGLSL.ts. */
  section(b: Breaker, d: number) {
    const { cut } = this
    const S = this.size(b)
    const shoulder = smoothstep(0, 30, d)
    cut.A = S * (1 - 0.45 * shoulder) * (1 - 0.4 * smoothstep(-7, -13, d))
    cut.L = (0.3 + S * lerp(0.56, 1.7, shoulder)) * lerp(2.1, 1, smoothstep(-38, 0, b.out))
    cut.lean = smoothstep(-15, -9, d) * 0.22 * (1 - smoothstep(0.5, 9, d))
    return cut
  }

  // ---- the surface ----

  /** Where the patch of water resting at (a, c) is now. */
  surface(a: number, c: number, out: Vec3) {
    let x = a
    let y = 0
    let z = c
    // Asked for hundreds of times a frame, so nothing here may leave anything behind to be swept up.
    const deep = 1 - smoothstep(SWELL_FADE[0], SWELL_FADE[1], c)
    if (deep > 0) for (const l of this.layers) {
      const ph = l.kx * a + l.kz * c - l.w * this.time
      const s = Math.sin(ph)
      x -= l.q * l.dx * s * deep
      z -= l.q * l.dz * s * deep
      y += l.a * Math.cos(ph) * deep
    }
    for (const b of this.breakers) {
      const u = c - b.z
      if (u < -60 || u > 60) continue
      const { A, L, lean } = this.section(b, openFace(b, a))
      const s = 1 / Math.cosh(u / (u > 0 ? L : L * 1.8))
      const f = s * s
      const tr = (u - 2.4 * L) / L
      y += A * (f - 0.16 * Math.exp(-tr * tr))
      z += A * lean * f * f
    }
    out.x = x
    out.y = y
    out.z = z
    return out
  }

  /** Which patch of water is now at world (x, z). */
  restAt(x: number, z: number, out = { x: 0, z: 0 }) {
    let a = x
    let c = z
    for (let i = 0; i < 8; i++) {
      const p = this.surface(a, c, this.p)
      const ex = p.x - x
      const ez = p.z - z
      a -= ex
      c -= ez * 0.8 // the front of a steep wave is folded tight; smaller steps settle
      if (ex * ex + ez * ez < 1e-6) break
    }
    out.x = a
    out.z = c
    return out
  }

  height(x: number, z: number) {
    const r = this.restAt(x, z, this.rest)
    return this.surface(r.x, r.z, this.p).y
  }

  normal(x: number, z: number, out: Vec3) {
    const e = 0.08
    const nx = this.height(x - e, z) - this.height(x + e, z)
    const nz = this.height(x, z - e) - this.height(x, z + e)
    const l = Math.sqrt(nx * nx + 4 * e * e + nz * nz)
    out.x = nx / l
    out.y = (2 * e) / l
    out.z = nz / l
    return out
  }

  velocity(x: number, z: number, out: Vec3) {
    const { x: a, z: c } = this.restAt(x, z, this.rest)
    let vx = 0
    let vy = 0
    let vz = 0
    const deep = 1 - smoothstep(SWELL_FADE[0], SWELL_FADE[1], c)
    if (deep > 0) for (const l of this.layers) {
      const ph = l.kx * a + l.kz * c - l.w * this.time
      const run = l.q * l.w * Math.cos(ph) * deep
      vx += run * l.dx
      vz += run * l.dz
      vy += l.a * l.w * Math.sin(ph) * deep
    }
    const speed = this.spec.speed
    for (const b of this.breakers) {
      const d = openFace(b, a)
      const u = c - b.z
      if (u < -30 || u > 25) continue
      const cut = this.section(b, d)
      const { A } = cut
      const L = cut.L * (u > 0 ? 1 : 1.8)
      const s = 1 / Math.cosh(u / L)
      const eta = A * s * s
      // A wave passes through water, carrying it forward only a little; the surface rises ahead and falls behind.
      vz += (speed * eta) / (SHELF + eta)
      vy += (2 * speed * eta * Math.tanh(u / L)) / L
      // Broken water is different: the whole front travels with the wave.
      const front = this.front(d, u)
      vz += (speed * 0.95 - vz) * front
      vy *= 1 - front
    }
    out.x = vx
    out.y = vy
    out.z = vz
    return out
  }

  private front(d: number, u: number) {
    return smoothstep(-5.5, -9, d) * smoothstep(-5, -1.2, u) * (1 - smoothstep(1.4, 3.2, u))
  }

  depth(x: number, z: number) {
    return this.height(x, z) - sandHeight(x, z)
  }

  turbulence(x: number, z: number) {
    const { x: a, z: c } = this.restAt(x, z, this.rest)
    let t = 0
    for (const b of this.breakers) t = Math.max(t, this.front(openFace(b, a), c - b.z) * Math.min(1, this.size(b) / 1.5))
    return t
  }

  breakAt(x: number, z: number): BreakPoint | undefined {
    const { x: a, z: c } = this.restAt(x, z, this.rest)
    let best: Breaker | undefined
    for (const b of this.breakers) if (b.z < c + 3 && (!best || b.z > best.z)) best = b
    return best && { ahead: c - best.z, face: openFace(best, a), side: a >= best.peakX ? 1 : -1, size: this.size(best), speed: this.spec.speed, id: best.id }
  }

  // ---- the waves coming in ----

  /** Moves the sea on. `nearX` is where the surfer waits, so peaks turn up within reach of him. */
  step(dt: number, nearX: number) {
    this.time += dt
    const { breakZ, speed, fadeZ } = this.spec
    for (const b of this.breakers) {
      b.z += speed * dt
      if (b.z < breakZ) b.out = (b.z - breakZ) * 0.7
      else {
        // The break starts gently, then runs in faster and slower sections.
        b.age += dt
        const base = lerp(1.8, 4.6, smoothstep(0, 3.5, b.age)) + b.fast * smoothstep(3, 6, b.age)
        b.out += (base + Math.sin(b.age * 0.9) * 1.3 * smoothstep(3, 5, b.age)) * dt
      }
    }
    if (this.breakers.length && this.breakers[0].z >= fadeZ[1]) this.breakers = this.breakers.filter((b) => b.z < fadeZ[1])
    this.nextWave -= dt
    if (this.nextWave <= 0) this.spawn(-SPAWN, nearX)
  }

  spawn(z: number, nearX: number) {
    const { range, size, setWaves, gap, lull } = this.spec
    const side = this.random() < 0.5 ? -1 : 1
    // Waves come in sets. The biggest is usually in the middle.
    const place = Math.sin(((this.inSet + 0.5) / setWaves) * Math.PI)
    const { big, quick, bombs } = this.mood
    const bomb = this.random() < bombs
    this.breakers.push({
      id: ++this.ids,
      z,
      peakX: clamp(nearX, ...range) + side * lerp(7, 10, this.random()),
      size: lerp(size[0], size[1], clamp(place * 0.6 + this.random() * 0.5 - 0.1, 0, 1)) + big + (bomb ? 0.55 : 0),
      fast: quick,
      bomb,
      out: 0,
      age: 0,
    })
    this.inSet = (this.inSet + 1) % setWaves
    this.nextWave = this.inSet ? gap : lull
  }

  /** Makes sure a clean wave is on its way to someone who has just reached the line-up. */
  freshen(nearX: number, from = -72) {
    this.breakers = this.breakers.filter((b) => b.z > this.spec.breakZ + 12 || b.z < Math.min(-50, from))
    if (this.breakers.some((b) => b.z < 0 && b.z > -110)) return
    // A whole set, already rolling in.
    const { setWaves, gap, lull, speed } = this.spec
    this.breakers = this.breakers.filter((b) => b.z > 0)
    this.inSet = 0
    for (let i = 0; i < setWaves; i++) this.spawn(from - i * gap * speed, nearX)
    this.nextWave = Math.max(gap, lull - (SPAWN + from - (setWaves - 1) * gap * speed) / speed)
  }
}
