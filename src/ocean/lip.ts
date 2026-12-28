import { clamp, smoothstep, type Vec3 } from '../core/math.ts'
import { openFace, type OceanField } from './OceanField.ts'

const fract = (v: number) => v - Math.floor(v)
function hash(x: number, y: number) {
  let a = fract(x * 0.1031)
  let b = fract(y * 0.1031)
  let c = a
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33)
  a += d
  b += d
  c += d
  return fract((a + b) * c)
}
/** vnoise() of noiseGLSL. */
function noise(x: number, y: number) {
  const i = Math.floor(x)
  const j = Math.floor(y)
  const u = smoothstep(0, 1, x - i)
  const v = smoothstep(0, 1, y - j)
  const row = (k: number) => hash(i, k) * (1 - u) + hash(i + 1, k) * u
  return row(j) * (1 - v) + row(j + 1) * v
}

const FROM = -3
const TO = 6
const STEP = 0.08

/**
 * A slice through the nearest breaking wave as it is drawn, thrown lip and all, square to its crest. The simulated sea
 * has one height everywhere; this has a roof. Kept in step with "The lip" in wavesGLSL.ts.
 */
export class Slice {
  private n = 0
  private y = new Float32Array(Math.ceil((TO - FROM) / STEP) + 1)
  private z = new Float32Array(this.y.length)
  private p: Vec3 = { x: 0, y: 0, z: 0 }

  /** Cuts the slice at x. `time` is the clock the sea is drawn by. Does nothing where no lip is being thrown. */
  cut(sea: OceanField, x: number, z: number, time: number) {
    this.n = 0
    const wave = sea.breakers.find((b) => z - b.z > FROM && z - b.z < TO && openFace(b, x) < 3)
    if (!wave) return
    const a = sea.restAt(x, z).x
    const d = openFace(wave, a)
    if (d < -10) return
    const { A, L } = sea.section(wave, d)
    const size = A
    const ragged = (noise(a * 1.1, time * 0.7) - 0.5) + (noise(a * 2.6, time * 1.5) - 0.5) * 0.25
    const fly = 1 - smoothstep(-3.6, 2.2, d + ragged)
    const whole = size * smoothstep(-10, -5, d + ragged * 1.5)
    const long = L
    for (let u = FROM; u < TO; u += STEP) {
      const s = 1 / Math.cosh(u / (u > 0 ? long : long * 1.8))
      const t = fly * smoothstep(0.55, 1, s * s)
      const p = sea.surface(a, wave.z + u, this.p)
      this.z[this.n] = p.z + whole * 1.8 * t
      this.y[this.n++] = p.y + whole * (0.9 * t - 1.82 * t * t)
    }
  }

  /** Whether there was a lip to cut through. */
  get cuts() {
    return this.n > 0
  }

  /** Is this point in the water, the thickness of the lip included? */
  wet(z: number, y: number) {
    let above = 0
    for (let i = 1; i < this.n; i++) {
      const a = this.z[i - 1]
      const b = this.z[i]
      if (a < z !== b < z && this.y[i - 1] + ((this.y[i] - this.y[i - 1]) * (z - a)) / (b - a) > y) above++
    }
    return above % 2 === 1
  }

  /** How far this point is from the nearest water. */
  gap(z: number, y: number) {
    let least = Infinity
    for (let i = 1; i < this.n; i++) {
      const a = this.z[i - 1]
      const b = this.y[i - 1]
      const dz = this.z[i] - a
      const dy = this.y[i] - b
      const t = clamp(((z - a) * dz + (y - b) * dy) / (dz * dz + dy * dy + 1e-9), 0, 1)
      const ez = a + dz * t - z
      const ey = b + dy * t - y
      least = Math.min(least, ez * ez + ey * ey)
    }
    return Math.sqrt(least)
  }

  /**
   * The nearest place to (z, y) with clear air all round it: over the top, or out under the roof.
   * Undefined when there is none close by.
   */
  way(z: number, y: number, room = 0.2): { z: number; y: number } | undefined {
    if (!this.n || (this.gap(z, y) >= room && !this.wet(z, y))) return { z, y }
    // Rings outward, so the first found is the nearest.
    for (let r = 0.05; r < 1.1; r += 0.05) {
      for (let k = 0; k < 16; k++) {
        const to = { z: z + r * Math.cos((k * Math.PI) / 8), y: y + r * Math.sin((k * Math.PI) / 8) }
        if (this.gap(to.z, to.y) >= room && !this.wet(to.z, to.y)) return to
      }
    }
  }
}
