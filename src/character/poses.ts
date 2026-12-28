import { mix, type Foot, type Hand, type Pose, type V3 } from './rig.ts'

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
  hips: [0, 0.205, -0.36], hipFront: [0, -1, 0.05], hipUp: [0, 0.05, 1],
  chestFront: [0, -1, 0.55], chestUp: [0, 0.5, 1], look: [0, 0.0, 1],
  handL: { pos: [0.4, 0.05, 0.5], elbow: [0.6, 0.8, -0.2], fingers: [0, -0.4, 1], palm: [0, -1, -0.4], curl: FLAT },
  handR: { pos: [-0.4, 0.05, 0.5], elbow: [-0.6, 0.8, -0.2], fingers: [0, -0.4, 1], palm: [0, -1, -0.4], curl: FLAT },
  footL: { pos: [0.11, 0.215, -1.36], knee: [0, -1, 0], toes: [0, -0.35, -1], sole: [0, -1, 0.3] },
  footR: { pos: [-0.11, 0.215, -1.36], knee: [0, -1, 0], toes: [0, -0.35, -1], sole: [0, -1, 0.3] },
  smile: 0,
}

// Hands planted under his ribs, arms straightening, toes dug into the tail.
export const PUSH: Pose = {
  ...PRONE,
  hips: [0, 0.4, -0.34], hipFront: [0, -1, 0.3], hipUp: [0, 0.28, 1],
  chestFront: [0, -0.85, 0.7], chestUp: [0, 0.65, 0.85],
  handL: { pos: [0.23, 0.13, 0.12], elbow: [0.5, 0.2, -1], fingers: [0, 0, 1], palm: [0, -1, 0], curl: FLAT },
  handR: { pos: [-0.23, 0.13, 0.12], elbow: [-0.5, 0.2, -1], fingers: [0, 0, 1], palm: [0, -1, 0], curl: FLAT },
  footL: { pos: [0.1, 0.2, -1.17], knee: [0, -1, 0.15], toes: [0, -1, -0.15], sole: [0, -0.15, 1] },
  footR: { pos: [-0.1, 0.2, -1.17], knee: [0, -1, 0.15], toes: [0, -1, -0.15], sole: [0, -0.15, 1] },
}

/** Duck diving: arms locked, one foot driving the tail down, the other leg trailing up behind. */
export const DIVE: Pose = {
  ...PUSH,
  hips: [0, 0.44, -0.36], hipFront: [0, -1, 0.35], hipUp: [0, 0.3, 1], chestFront: [0, -0.8, 0.8], chestUp: [0, 0.75, 0.8],
  footR: { pos: [-0.1, 0.2, -1.25], knee: [0, -1, 0.15], toes: [0, -0.8, -0.5], sole: [0, -0.5, 0.8] },
  footL: { pos: [0.13, 0.66, -1.2], knee: [0.15, -1, 0.3], toes: [0, 0.1, -1], sole: [0, -1, 0.1] },
}

// Hips up, front knee driving to his chest, that foot on its way through. The back foot and both hands still carry him.
export const SNAP: Pose = {
  ...PUSH,
  hips: [0.05, 0.6, -0.36], hipFront: [-0.2, -1, 0.35], hipUp: [0, 0.3, 1],
  chestFront: [-0.1, -0.95, 0.55], chestUp: [0, 0.42, 1],
  footL: { pos: [0.09, 0.27, -0.3], knee: [0.25, 0.1, 1], toes: [-0.25, -0.35, 1], sole: [0, 1, 0.35] },
  footR: { pos: [0, 0.2, -0.86], knee: [-0.3, -0.9, 0.5], toes: [-0.25, -0.9, 0.25], sole: [0.1, 0.25, 0.9] },
}

// Low over both feet, hands just leaving the deck, eyes already down the line.
export const TUCK: Pose = {
  hips: [0.12, 0.46, -0.16], hipFront: [-0.75, -0.3, 0.6], hipUp: [-0.25, 0.9, 0.35],
  chestFront: [-0.55, -0.6, 0.75], chestUp: [-0.35, 0.85, 0.5], look: [0, 0, 1],
  handL: { pos: [-0.02, 0.36, 0.58], elbow: [0.6, 0.2, -0.8], fingers: [-0.2, -0.3, 1], palm: [0, -1, -0.3], curl: LOOSE },
  handR: { pos: [-0.36, 0.36, 0.1], elbow: [-0.2, 0.5, -1], fingers: [-0.4, -0.4, 0.8], palm: [0, -1, -0.2], curl: LOOSE },
  footL: { pos: [0.06, 0.16, 0.36], knee: [-0.6, 0.4, 0.8], toes: [-0.7, 0, 0.7], sole: [0, 1, 0] },
  footR: { pos: [0.07, 0.16, -0.48], knee: [-0.9, 0.2, 0.5], toes: [-0.9, 0, 0.3], sole: [0, 1, 0] },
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

/** Between lying and sitting: weight on his hands, legs swinging down either side. */
export const STRADDLE: Pose = {
  ...SIT,
  hips: [0, 0.27, -0.34], hipFront: [0, -0.75, 0.7], hipUp: [0, 0.65, 0.75],
  chestFront: [0, -0.7, 0.8], chestUp: [0, 0.8, 0.7],
  handL: { ...PUSH.handL, pos: [0.2, 0.14, 0.16] }, handR: { ...PUSH.handR, pos: [-0.2, 0.14, 0.16] },
  footL: { pos: [0.45, 0.0, -0.75], knee: [0.9, -0.4, 0.5], toes: [0.3, -0.6, -0.6], sole: [0, -0.4, 0.8] },
  footR: { pos: [-0.45, 0.0, -0.75], knee: [-0.9, -0.4, 0.5], toes: [-0.3, -0.6, -0.6], sole: [0, -0.4, 0.8] },
}

/** Getting back on, from the water on side `s` of the board (+1 is its left): arms over it, then a kick and a pull. */
export function hang(s: 1 | -1, kick: number): Pose {
  // He faces the board, so which hand is nearer the nose depends on the side.
  const hand = (k: 1 | -1): Hand => ({ pos: [s * 0.06, 0.13, 0.06 + s * k * 0.2], elbow: [s, 0.35, s * k * 0.5], fingers: [-s, 0, 0.25], palm: [0, -1, 0], curl: FLAT })
  const foot = (k: 1 | -1): Foot => ({ pos: [s * 0.68, -1.22 + kick * k * 0.06, -0.12 + s * k * 0.1 + kick * k * 0.16], knee: [-s, 0.1, 0], toes: [-s * 0.3, -1, -0.2], sole: [s * -0.8, 0.5, 0] })
  return {
    hips: [s * 0.54, -0.42, 0], hipFront: [-s, 0, 0.15], hipUp: [-s * 0.12, 1, 0.05],
    chestFront: [-s, -0.1, 0.25], chestUp: [-s * 0.3, 1, 0.08], look: [-s * 0.5, 0.05, 1],
    handL: hand(1), handR: hand(-1), footL: foot(1), footR: foot(-1), smile: 0,
  }
}
export function haul(s: 1 | -1, kick: number): Pose {
  const left = s > 0
  const near: Hand = { pos: [s * 0.2, 0.13, 0.02], elbow: [s, 0.6, -0.6], fingers: [-s * 0.4, 0, 1], palm: [0, -1, 0], curl: FLAT }
  const far: Hand = { pos: [-s * 0.18, 0.13, 0.22], elbow: [-s, 0.5, -0.7], fingers: [-s * 0.2, 0, 1], palm: [0, -1, 0], curl: FLAT }
  const foot = (k: 1 | -1): Foot => ({ pos: [s * 0.74 + k * 0.1, -0.02 + kick * k * 0.12, -1.0], knee: [0, -1, 0.1], toes: [s * 0.3, -0.3, -1], sole: [0, -1, 0.3] })
  return {
    hips: [s * 0.3, 0.2, -0.28], hipFront: [-s * 0.15, -1, 0.1], hipUp: [-s * 0.45, 0.2, 0.85],
    chestFront: [0, -1, 0.45], chestUp: [-s * 0.3, 0.5, 0.9], look: [-s * 0.1, 0.1, 1],
    handL: left ? near : far, handR: left ? far : near, footL: foot(1), footR: foot(-1), smile: 0,
  }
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

/**
 * On foot, seen from the water's surface: `bed` is where the sand is. Holds the board under one arm,
 * or by its rail where it is deep enough to float.
 */
export function wadePose(bed: number, steps: number, pace: number, float: number, time: number): Pose {
  const a = (steps / 1.45) * Math.PI * 2 // two steps to a stride
  const deep = Math.min(1, -bed)
  const foot = (s: 1 | -1) => {
    const p = a + (s > 0 ? 0 : Math.PI)
    const up = Math.max(0, Math.sin(p)) * pace
    // On the sand the foot goes back as fast as he goes forward; in the air it swings through, knee high in deeper water.
    return {
      pos: [s * 0.12, bed + 0.085 + up * (0.13 + 0.16 * deep), 0.02 - Math.cos(p) * 0.34 * pace] as V3,
      knee: [s * 0.18, 0, 1] as V3, toes: [s * 0.2, -0.75 * up * Math.max(0, Math.cos(p)) - 0.05, 1] as V3, sole: [0, 1, 0.3 * up] as V3,
    }
  }
  const roll = Math.sin(a) * pace
  const breath = Math.sin(time * 1.5) * (1 - pace)
  const lean = pace * (0.05 + 0.16 * deep)
  const y = bed + 0.955 + 0.022 * Math.cos(2 * a) * pace + breath * 0.002
  return {
    hips: [roll * -0.02, y, 0], hipFront: [roll * 0.12, 0, 1], hipUp: [roll * 0.04, 1, lean * 0.6],
    chestFront: [-roll * 0.14 + 0.05, -lean * 0.8, 1], chestUp: [0.03, 1, lean - breath * 0.01], look: [0, 0.02 - lean * 0.3, 1],
    // The free arm swings, and is held clear of the water when it is deep.
    handL: {
      pos: [0.33 + 0.24 * deep, y - 0.10 + 0.26 * deep, 0.12 + 0.06 * deep + Math.cos(a) * 0.22 * pace], elbow: [0.3 + 0.2 * deep, -0.8 * deep, -1],
      fingers: [0.1, -1 + 0.9 * deep, 0.3 + 0.7 * deep], palm: [-1 + 0.8 * deep, -deep, 0], curl: LOOSE,
    },
    handR: mix(
      { pos: [-0.36, y - 0.20, 0.06], elbow: [-1, 0.1, -0.6], fingers: [0.45, -1, 0.1], palm: [1, 0.35, 0], curl: [0.5, 0.7, 0.7, 0.7, 0.7] } as Hand,
      { pos: [-0.44, 0.14, 0.22], elbow: [-0.8, 0.5, -0.8], fingers: [-0.3, -0.35, 1], palm: [0, -1, -0.2], curl: LOOSE } as Hand,
      float,
    ),
    footL: foot(1), footR: foot(-1), smile: 0.1,
  }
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
