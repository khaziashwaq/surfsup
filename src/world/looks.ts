import { flags } from '../core/device'

type RGB = [number, number, number]

/** Everything that sets the light, the water's colour and the film, in one place. */
export type Look = {
  name: string
  sun: RGB // which way it is
  tint: RGB // its colour once it is through the air
  power: number
  sky: RGB // light from everywhere else
  fill: number // light bounced off the sea and sand onto the surfer
  cover: number // more cloud (+) or less (-), in steps of about 0.02
  above: number // how much brighter the sun is above the clouds than below them
  grey: number // 1: no blue anywhere
  haze: number // salt and damp in the air
  chop: number // small ripples: under 1 is glassy
  deep: RGB // the water's own colour
  loss: RGB // how fast water takes the light, per metre
  glow: RGB // sun through the wave
  exposure: number
  colour: number
  contrast: number
  shadows: RGB
  lights: RGB
  grain: number
  lens: number // depth of field: 0 for none
  bloom: number
}

const now: Look = {
  name: 'As it was', sun: [0.5, 0.2118, -0.78], tint: [1, 0.88, 0.6], power: 9, sky: [0.42, 0.48, 0.6], fill: 1, cover: 0, above: 1, grey: 0, haze: 1, chop: 1,
  deep: [0.007, 0.071, 0.112], loss: [0.62, 0.105, 0.085], glow: [0.10, 0.40, 0.56], exposure: 0.82, colour: 1.26, contrast: 0.6,
  shadows: [0.97, 1, 1.04], lights: [1.035, 1, 0.955], grain: 0.014, lens: 0, bloom: 0.035,
}

export const LOOKS: Look[] = [
  now,
  { ...now, name: 'Golden hour', tint: [1, 0.80, 0.52], deep: [0.008, 0.050, 0.070], glow: [0.13, 0.32, 0.30], colour: 1.12, contrast: 0.7, chop: 0.9, fill: 0.7, lens: 0.5 },
  { ...now, name: 'Tropical noon', sun: [0.42, 0.95, -0.5], tint: [1, 0.96, 0.9], power: 8.5, sky: [0.36, 0.47, 0.62], cover: -0.01, deep: [0.008, 0.115, 0.150], loss: [0.40, 0.060, 0.042], glow: [0.09, 0.34, 0.38], exposure: 0.70, colour: 1.08, contrast: 0.75, fill: 0.8 },
  { ...now, name: 'Grey day', tint: [0.97, 0.98, 1], power: 1.1, sky: [0.58, 0.62, 0.66], fill: 0.45, cover: 0.16, above: 3.6, grey: 1, haze: 2.4, deep: [0.020, 0.062, 0.062], glow: [0.3, 0.7, 0.62], exposure: 0.95, colour: 0.98, contrast: 0.6, shadows: [0.98, 1, 1.02], lights: [1, 1, 1], bloom: 0 },
  { ...now, name: 'Glassy dawn', sun: [0.62, 0.115, -0.78], tint: [1, 0.68, 0.50], power: 5.5, sky: [0.44, 0.46, 0.60], cover: -0.02, haze: 2.2, chop: 0.42, deep: [0.012, 0.050, 0.075], glow: [0.16, 0.27, 0.28], exposure: 0.98, colour: 1.08, contrast: 0.45, fill: 0.6 },
  { ...now, name: 'Storm light', sun: [0.5, 0.33, -0.7], tint: [1, 0.90, 0.74], power: 8, sky: [0.24, 0.29, 0.35], fill: 0.4, cover: 0.055, above: 0.55, grey: 0.65, haze: 1.6, chop: 1.35, deep: [0.008, 0.050, 0.062], glow: [0.10, 0.32, 0.31], exposure: 0.86, colour: 0.98, contrast: 0.95, bloom: 0.02 },
  { ...now, name: 'Sunset', sun: [0.40, 0.085, -0.92], tint: [1, 0.52, 0.22], power: 8, sky: [0.30, 0.31, 0.46], fill: 0.35, haze: 1.5, chop: 0.8, deep: [0.010, 0.030, 0.058], glow: [0.22, 0.25, 0.30], exposure: 0.92, colour: 1.12, contrast: 0.75, lens: 0.5, bloom: 0.05 },
  { ...now, name: 'Raw camera', sun: [-0.55, 0.62, 0.45], tint: [1, 0.94, 0.84], power: 8.5, sky: [0.34, 0.43, 0.56], fill: 0.35, deep: [0.010, 0.070, 0.088], glow: [0.09, 0.28, 0.30], exposure: 0.72, colour: 1.04, contrast: 0.85, shadows: [1, 1, 1], lights: [1, 1, 1], grain: 0.022, bloom: 0 },
  { ...now, name: 'Magazine cover', sun: [0.75, 0.52, -0.25], tint: [1, 0.92, 0.80], power: 9, sky: [0.34, 0.44, 0.58], fill: 0.55, cover: -0.02, deep: [0.007, 0.080, 0.108], glow: [0.08, 0.31, 0.35], exposure: 0.74, colour: 1.10, contrast: 0.9, lens: 1.6 },
  { ...now, name: 'Cinema film', sun: [0.6, 0.30, -0.6], tint: [1, 0.86, 0.66], power: 7.5, sky: [0.36, 0.42, 0.52], fill: 0.5, haze: 1.8, deep: [0.010, 0.052, 0.064], glow: [0.11, 0.27, 0.26], exposure: 0.82, colour: 0.96, contrast: 0.55, shadows: [0.90, 1.0, 1.06], lights: [1.05, 1.0, 0.92], grain: 0.04, lens: 0.9, bloom: 0.06 },
  { ...now, name: 'After the rain', sun: [0.55, 0.38, -0.65], tint: [1, 0.90, 0.72], power: 8.5, sky: [0.38, 0.45, 0.54], fill: 0.6, cover: 0.03, haze: 2.6, deep: [0.008, 0.080, 0.080], glow: [0.10, 0.37, 0.29], exposure: 0.80, colour: 1.08, contrast: 0.75 },
]

/** ?look=1 to ?look=10 try the others on. */
export const LOOK = LOOKS[Number(flags.get('look') ?? 0)] ?? now
export const rgb = (c: readonly number[]) => `vec3(${c.map((n) => n.toFixed(4)).join(', ')})`
