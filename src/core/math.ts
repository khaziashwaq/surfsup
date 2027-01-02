export const G = 9.81
/** Math.hypot, without the rubbish it leaves behind and several times as fast. */
export const hypot = (x: number, y: number, z = 0, w = 0) => Math.sqrt(x * x + y * y + z * z + w * w)
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** Share of the way to a target covered in dt, the same at any frame rate. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)
/** The shortest signed turn from angle a to angle b. */
export const angleTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a))
/** Fits THREE.Vector3, without the simulation needing three. */
export type Vec3 = { x: number; y: number; z: number }
