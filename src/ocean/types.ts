import type { Vec3 } from '../core/math.ts'

/**
 * The contract between the sea and everything that floats, rides or crashes in it.
 * World space: +z is the beach, -z the horizon, y is up, metres and seconds.
 * Any point may be asked about, at any time. Results go into `out`, so sampling makes no garbage.
 */
export interface OceanSampler {
  /** Height of the water surface. */
  height(x: number, z: number): number
  /** Unit normal of the surface. */
  normal(x: number, z: number, out: Vec3): Vec3
  /** How fast the water itself is moving at the surface, in m/s. Not the speed of the wave shape. */
  velocity(x: number, z: number, out: Vec3): Vec3
  /** From the surface down to the sand. */
  depth(x: number, z: number): number
  /** How violently the water is churning: 0 is clean, 1 is the heart of the white water. */
  turbulence(x: number, z: number): number
  /** The breaking wave being ridden at this point, or the next to arrive from the horizon. */
  breakAt(x: number, z: number): BreakPoint | undefined
}

/** Where a point sits on a breaking wave. */
export type BreakPoint = {
  /** Metres in front of the crest. Negative is behind it. */
  ahead: number
  /** Metres along the crest from the breaking edge. Positive is open face, negative has broken. */
  face: number
  /** Which way the open face runs from the peak: +1 towards +x, -1 towards -x. */
  side: 1 | -1
  /** Crest height in metres. */
  size: number
  /** How fast it is moving towards the beach, m/s. */
  speed: number
  /** Changes when the next wave takes over. */
  id: number
}

/** One layer of open-ocean swell. */
export type Swell = {
  length: number // crest to crest, metres
  height: number // amplitude, metres
  angle: number // direction of travel, radians; 0 runs straight at the beach
  steepness: number // 0 is a smooth sine; 1 moves water in circles, as deep water does; more is more peaked
}

/** How waves break at a place. */
export type BreakSpec = {
  speed: number // m/s towards the beach
  breakZ: number // where the peak starts to throw
  fadeZ: [number, number] // where the wave dies on the inside
  range: [number, number] // x limits of the peak
  size: [number, number]
  setWaves: number // waves in a set
  gap: number // seconds between the waves of a set
  lull: number // seconds of rest after it
}
