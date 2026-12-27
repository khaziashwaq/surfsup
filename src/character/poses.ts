import { mix, type Hand, type Pose, type V3 } from './rig'

const FLAT: Hand['curl'] = [0.1, 0.05, 0.05, 0.05, 0.05]
const LOOSE: Hand['curl'] = [0.2, 0.22, 0.28, 0.32, 0.36]
export const SHAKA: Hand['curl'] = [-0.55, 1, 1.02, 1, -0.06]

export const SIT: Pose = {
  hips: [0, 0.2, -0.3], hipFront: [0, 0, 1], hipUp: [0, 1, -0.08],
  chestFront: [0, -0.12, 1], chestUp: [0, 1, 0.12], look: [0, -0.02, 1],
  handL: { pos: [0.21, 0.24, 0.08], elbow: [0.7, 0, -0.7], fingers: [-0.25, -0.35, 1], palm: [0, -1, -0.3], curl: LOOSE },
  handR: { pos: [-0.21, 0.24, 0.08], elbow: [-0.7, 0, -0.7], fingers: [0.25, -0.35, 1], palm: [0, -1, -0.3], curl: LOOSE },
  footL: { pos: [0.39, -0.32, 0.08], knee: [0.5, 0.5, 1], toes: [0.2, -0.5, 1], sole: [0, 1, 0.5] },
  footR: { pos: [-0.39, -0.32, 0.08], knee: [-0.5, 0.5, 1], toes: [-0.2, -0.5, 1], sole: [0, 1, 0.5] },
  smile: 0.1,
}

export const PRONE: Pose = {
  hips: [0, 0.19, -0.42], hipFront: [0, -1, 0.02], hipUp: [0, 0.06, 1],
  chestFront: [0, -1, 0.55], chestUp: [0, 0.5, 1], look: [0, 0.0, 1],
  handL: { pos: [0.4, 0.05, 0.5], elbow: [0.6, 0.8, -0.2], fingers: [0, -0.4, 1], palm: [0, -1, -0.4], curl: FLAT },
  handR: { pos: [-0.4, 0.05, 0.5], elbow: [-0.6, 0.8, -0.2], fingers: [0, -0.4, 1], palm: [0, -1, -0.4], curl: FLAT },
  footL: { pos: [0.1, 0.17, -1.31], knee: [0, -1, 0], toes: [0, -0.35, -1], sole: [0, -1, 0.3] },
  footR: { pos: [-0.1, 0.17, -1.31], knee: [0, -1, 0], toes: [0, -0.35, -1], sole: [0, -1, 0.3] },
  smile: 0,
}

// Hands planted, chest up, hips lifting.
export const PUSH: Pose = {
  ...PRONE,
  hips: [0, 0.42, -0.42], hipFront: [0, -1, 0.35], hipUp: [0, 0.3, 1],
  chestFront: [0, -0.8, 0.8], chestUp: [0, 0.75, 0.8],
  handL: { pos: [0.23, 0.14, 0.12], elbow: [0.5, 0.2, -1], fingers: [0, 0, 1], palm: [0, -1, 0], curl: FLAT },
  handR: { pos: [-0.23, 0.14, 0.12], elbow: [-0.5, 0.2, -1], fingers: [0, 0, 1], palm: [0, -1, 0], curl: FLAT },
  footL: { pos: [0.1, 0.2, -1.12], knee: [0, -1, 0.4], toes: [0, -0.8, -0.5], sole: [0, -0.5, 0.8] },
  footR: { pos: [-0.1, 0.2, -1.12], knee: [0, -1, 0.4], toes: [0, -0.8, -0.5], sole: [0, -0.5, 0.8] },
}

// Front foot sweeps through between the hands.
export const TUCK: Pose = {
  hips: [0.1, 0.55, -0.26], hipFront: [-0.5, -0.7, 0.6], hipUp: [-0.1, 0.75, 0.8],
  chestFront: [-0.35, -0.75, 0.7], chestUp: [-0.1, 0.7, 0.75], look: [0, 0, 1],
  handL: { pos: [0.24, 0.16, 0.26], elbow: [0.6, 0.3, -1], fingers: [0, 0, 1], palm: [0, -1, 0], curl: FLAT },
  handR: { pos: [-0.24, 0.16, 0.18], elbow: [-0.6, 0.3, -1], fingers: [0, 0, 1], palm: [0, -1, 0], curl: FLAT },
  footL: { pos: [0.05, 0.17, 0.3], knee: [-0.1, 1, 0.8], toes: [-0.6, 0, 0.8], sole: [0, 1, 0] },
  footR: { pos: [0.02, 0.19, -0.62], knee: [-0.4, -0.3, 0.8], toes: [-0.6, -0.3, 0.5], sole: [0.3, 0.8, 0.5] },
  smile: 0,
}

// Side-on, knees soft, front arm leading. Regular-footed: left foot forward.
export const RIDE: Pose = {
  hips: [0.13, 0.72, -0.1], hipFront: [-1, 0, 0.45], hipUp: [-0.32, 1, 0.12],
  chestFront: [-0.75, -0.25, 0.8], chestUp: [-0.42, 1, 0.2], look: [-0.12, -0.06, 1],
  handL: { pos: [-0.2, 1.08, 0.66], elbow: [0.5, -0.6, -0.4], fingers: [-0.25, 0.05, 1], palm: [-0.2, -1, 0.1], curl: LOOSE },
  handR: { pos: [-0.3, 1.12, -0.5], elbow: [0.4, -0.7, -0.6], fingers: [-0.7, 0.15, -0.6], palm: [-0.2, -1, 0.1], curl: LOOSE },
  footL: { pos: [0.06, 0.16, 0.4], knee: [-0.75, 0.2, 0.7], toes: [-0.8, 0, 0.6], sole: [0, 1, 0] },
  footR: { pos: [0.09, 0.16, -0.46], knee: [-1, 0.2, 0.25], toes: [-1, 0, 0.05], sole: [0, 1, 0] },
  smile: 0.2,
}

export const BARREL: Pose = {
  ...RIDE,
  hips: [0.16, 0.43, -0.12], hipUp: [-0.6, 1, 0.25], chestUp: [-0.85, 0.8, 0.42], chestFront: [-0.8, -0.6, 0.8],
  handL: { ...RIDE.handL, pos: [-0.28, 0.72, 0.68] },
  handR: { ...RIDE.handR, pos: [-0.42, 0.78, -0.36], fingers: [-1, 0.2, -0.2] },
}

export const STAND: Pose = {
  hips: [0.02, 0.985, 0], hipFront: [0.08, 0, 1], hipUp: [0.05, 1, 0],
  chestFront: [-0.05, 0.03, 1], chestUp: [-0.03, 1, -0.03], look: [-0.1, 0.03, 1],
  handL: { pos: [0.31, 0.86, 0.05], elbow: [0.5, 0, -1], fingers: [0.02, -1, 0.15], palm: [-1, 0, 0.1], curl: LOOSE },
  handR: { pos: [-0.29, 0.86, 0.06], elbow: [-0.5, 0, -1], fingers: [-0.02, -1, 0.15], palm: [1, 0, 0.1], curl: LOOSE },
  footL: { pos: [0.15, 0.085, 0.04], knee: [0.25, 0, 1], toes: [0.35, 0, 1], sole: [0, 1, 0] },
  footR: { pos: [-0.11, 0.085, -0.04], knee: [-0.15, 0, 1], toes: [-0.28, 0, 1], sole: [0, 1, 0] },
  smile: 0,
}

/** A shaka, wrist rocking, thrown with one hand from any pose. `toward` is where the viewer is. */
export function shaka(base: Pose, side: 'L' | 'R', at: V3, toward: V3, amount: number, time: number): Pose {
  const s = side === 'L' ? 1 : -1
  const rock = Math.sin(time * 11) * 0.42 * Math.max(0, Math.sin(time * 1.9 + 0.6) * 0.5 + 0.7)
  // Back of the hand to the viewer, knuckles up, thumb and little finger out to the sides.
  const hand: Hand = {
    pos: at, elbow: [s * 0.7, -1, -0.15],
    fingers: [Math.sin(rock) * 1 + s * -0.12, Math.cos(rock), 0.05],
    palm: [-toward[0], -toward[1] * 0.3, -toward[2]], curl: SHAKA,
  }
  const key = side === 'L' ? 'handL' : 'handR'
  return { ...base, [key]: mix(base[key], hand, amount), smile: base.smile + (0.62 - base.smile) * amount }
}
