import type { BreakSpec, Swell } from '../ocean/types.ts'

/** Everything that makes one place different from another. New places are new entries, not new code. */
export type Destination = {
  id: string
  name: string
  swells: Swell[]
  surf: BreakSpec
  lineup: { x: number; z: number } // where to sit and wait
  beach: { x: number; z: number } // where to start on foot
  rocks: { x: number; z: number; r: number }[] // by the way in: where, and how big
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
  surf: { speed: 6, breakZ: -2, fadeZ: [82, 98], range: [-120, 120], size: [2.5, 3.3], setWaves: 3, gap: 11, lull: 20 },
  lineup: { x: 0, z: 0 },
  beach: { x: 0.5, z: 109.5 },
  rocks: [
    { x: -10.2, z: 103.6, r: 0.75 }, { x: -12.4, z: 104.6, r: 1.15 }, { x: -11.4, z: 102.2, r: 0.5 }, { x: -8.6, z: 103, r: 0.35 }, { x: -15, z: 103.2, r: 0.9 },
    { x: 5.6, z: 101.8, r: 0.6 }, { x: 6.9, z: 102.6, r: 1 }, { x: 4.5, z: 101, r: 0.35 }, { x: 8.4, z: 101.9, r: 0.75 }, { x: 17.6, z: 105.4, r: 1.2 },
  ],
  bounds: { x: [-185, 185], z: [-170, 97] },
}
