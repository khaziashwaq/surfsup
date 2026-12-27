import type { BreakSpec, Swell } from '../ocean/types.ts'

/** Everything that makes one place different from another. New places are new entries, not new code. */
export type Destination = {
  id: string
  name: string
  swells: Swell[]
  surf: BreakSpec
  lineup: { x: number; z: number } // where to sit and wait
  bounds: { x: [number, number]; z: [number, number] } // how far you can paddle
}

export const TROPICAL: Destination = {
  id: 'tropical',
  name: 'Tropical Paradise',
  swells: [
    { length: 92, height: 0.24, angle: 0.1, steepness: 1.3 },
    { length: 61, height: 0.17, angle: -0.22, steepness: 1.3 },
    { length: 37, height: 0.1, angle: 0.34, steepness: 1.3 },
    { length: 23, height: 0.055, angle: -0.5, steepness: 1.3 },
    { length: 14, height: 0.03, angle: 0.75, steepness: 1.3 },
  ],
  surf: { speed: 5.2, breakZ: -2, fadeZ: [82, 98], range: [-120, 120], size: [1.65, 2.25], setWaves: 3, gap: 11, lull: 20 },
  lineup: { x: 0, z: 0 },
  bounds: { x: [-185, 185], z: [-170, 97] },
}
