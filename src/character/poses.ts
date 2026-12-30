import { mix, type Foot, type Hand, type Pose, type V3 } from './rig.ts'

const FLAT: Hand['curl'] = [0.1, 0.05, 0.05, 0.05, 0.05]
const LOOSE: Hand['curl'] = [0.2, 0.22, 0.28, 0.32, 0.36]
export const SHAKA: Hand['curl'] = [-0.55, 1, 1.02, 1, -0.06]

/** Where his feet are on the board. */
const FRONT = 0.33
const REAR = -0.4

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
  chestFront: [0, -1, 0.62], chestUp: [0, 0.6, 1], look: [0, 0.03, 1],
  handL: { pos: [0.4, 0.05, 0.5], elbow: [0.6, 0.8, -0.2], fingers: [0, -0.4, 1], palm: [0, -1, -0.4], curl: FLAT },
  handR: { pos: [-0.4, 0.05, 0.5], elbow: [-0.6, 0.8, -0.2], fingers: [0, -0.4, 1], palm: [0, -1, -0.4], curl: FLAT },
  footL: { pos: [0.085, 0.235, -1.36], knee: [0, -1, 0], toes: [0, -0.2, -1], sole: [0, -1, 0.2] },
  footR: { pos: [-0.085, 0.235, -1.36], knee: [0, -1, 0], toes: [0, -0.2, -1], sole: [0, -1, 0.2] },
  smile: 0,
}

/** Which row of a table of moments we are in. */
function lastBefore(rows: readonly (readonly [number, ...unknown[]])[], t: number) {
  let k = 0
  while (k + 1 < rows.length && rows[k + 1][0] <= t) k++
  return k
}

/**
 * One arm of the paddle stroke, as coaches teach it. The hand slides in by the nose, fingers first; the elbow stays high while the
 * forearm drops to make a paddle of itself; it pulls straight back, deep beside the rail, and leaves the water at the hip. Coming
 * forward the elbow leads until the hand has passed the shoulder. Each row: when, wrist (out, up, along), elbow, fingers.
 */
const STROKE: [number, V3, V3, V3][] = [
  [0.00, [0.27, 0.09, 0.62], [0.75, 0.75, -0.1], [-0.05, -0.55, 1]],
  [0.10, [0.30, -0.08, 0.58], [0.85, 0.7, 0.1], [0, -1, 0.65]],
  [0.24, [0.34, -0.30, 0.34], [0.95, 0.55, 0.05], [0, -1, 0.1]],
  [0.40, [0.35, -0.35, 0.04], [0.9, 0.5, -0.5], [0, -1, -0.2]],
  [0.52, [0.37, -0.21, -0.20], [0.7, 0.7, -0.9], [0, -0.9, -0.6]],
  [0.61, [0.42, 0.05, -0.31], [0.6, 1, -0.7], [0, -0.7, -0.75]],
  [0.74, [0.52, 0.27, -0.05], [0.7, 1.1, -0.15], [0.05, -1, -0.1]],
  [0.88, [0.42, 0.30, 0.36], [0.85, 0.9, 0.05], [0, -0.6, 0.8]],
]
/** `turn` is how far through the stroke, 0 to 1, the hand touching the water at 0. */
export function strokeArm(s: 1 | -1, turn: number): Hand {
  const t = ((turn % 1) + 1) % 1
  const n = STROKE.length
  const k = lastBefore(STROKE, t)
  const row = (i: number) => STROKE[(i + n) % n]
  const from = row(k)[0]
  const u = (t - from) / ((k + 1 < n ? row(k + 1)[0] : 1) - from)
  // A smooth curve through all of them, round and round.
  const curve = (c: 1 | 2 | 3) => [0, 1, 2].map((a) => {
    const [p0, p1, p2, p3] = [k - 1, k, k + 1, k + 2].map((i) => row(i)[c][a])
    return p1 + 0.5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)))
  }) as V3
  const mirror = ([x, y, z]: V3): V3 => [s * x, y, z]
  const fingers = curve(3)
  return { pos: mirror(curve(1)), elbow: mirror(curve(2)), fingers: mirror(fingers), palm: [0, -Math.max(0.25, fingers[2]), -Math.max(0.3, -fingers[1])], curl: FLAT }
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

/*
 * Popping up, as measured on 23 surfers (Borgonovo-Santos and others, Sensors 2021, 21, 1783): 1.2 seconds in all. For the first
 * three fifths both hands push, a forearm's length apart, with the whole weight of the body, and the arms are straight well before
 * the end. Then both feet land together, about 63 cm apart, knees bent to a right angle, with more of the weight on the front one.
 */

/** Hands flat beside the lower ribs, elbows folded up behind them. The chest has not moved yet. */
export const LOAD: Pose = {
  ...PRONE,
  chestFront: [0, -1, 0.42], chestUp: [0, 0.42, 1],
  handL: { pos: [0.23, 0.125, 0.05], elbow: [0.45, 1, -0.9], fingers: [-0.1, 0, 1], palm: [0, -1, 0], curl: FLAT },
  handR: { pos: [-0.23, 0.125, 0.05], elbow: [-0.45, 1, -0.9], fingers: [0.1, 0, 1], palm: [0, -1, 0], curl: FLAT },
  footL: { ...PUSH.footL, pos: [0.09, 0.2, -1.22] }, footR: { ...PUSH.footR, pos: [-0.09, 0.2, -1.22] },
}

/** Arms straight, chest high, eyes on the way down the wave. The hips are only just following. */
export const PRESS: Pose = {
  ...LOAD,
  hips: [0, 0.42, -0.4], hipFront: [0, -1, 0.42], hipUp: [0, 0.42, 1],
  chestFront: [0, -0.72, 0.85], chestUp: [0, 0.85, 0.72], look: [0, 0.05, 1],
  handL: { ...LOAD.handL, elbow: [0.6, 0.15, -1] }, handR: { ...LOAD.handR, elbow: [-0.6, 0.15, -1] },
  footL: { ...PUSH.footL, pos: [0.08, 0.2, -1.12] }, footR: { ...PUSH.footR, pos: [-0.08, 0.2, -1.1] },
}

/** For an instant only his hands are on the board. The hips have shot up and both knees are coming through under them. */
export const SPRING: Pose = {
  ...PRESS,
  hips: [0.05, 0.66, -0.33], hipFront: [-0.32, -0.95, 0.5], hipUp: [0, 0.42, 1],
  chestFront: [-0.12, -0.95, 0.5], chestUp: [0, 0.45, 1], look: [0, 0.1, 1],
  footL: { pos: [0.08, 0.31, -0.22], knee: [-0.05, 0.2, 1], toes: [-0.45, -0.3, 1], sole: [0, 1, 0.3] },
  footR: { pos: [0.05, 0.33, -0.66], knee: [-0.5, -0.1, 0.9], toes: [-0.6, -0.6, 0.5], sole: [0.05, 0.8, 0.6] },
}

/** Both feet down, low over them, fingertips only now leaving the deck. */
export const LAND: Pose = {
  hips: [0.13, 0.46, -0.13], hipFront: [-0.8, -0.3, 0.6], hipUp: [-0.35, 0.85, 0.5],
  chestFront: [-0.6, -0.7, 0.7], chestUp: [-0.4, 0.72, 0.68], look: [0, 0.08, 1],
  handL: { pos: [0.02, 0.3, 0.55], elbow: [0.6, 0.2, -0.8], fingers: [-0.2, -0.45, 1], palm: [0, -1, -0.3], curl: LOOSE },
  handR: { pos: [-0.38, 0.32, 0.12], elbow: [-0.3, 0.5, -1], fingers: [-0.4, -0.5, 0.8], palm: [0, -1, -0.2], curl: LOOSE },
  footL: { pos: [0.06, 0.16, FRONT], knee: [-0.6, 0.4, 0.8], toes: [-0.7, 0, 0.7], sole: [0, 1, 0] },
  footR: { pos: [0.08, 0.16, REAR], knee: [-0.9, 0.2, 0.5], toes: [-0.95, 0, 0.2], sole: [0, 1, 0] },
  smile: 0,
}

// Side-on, knees soft, front arm leading. Regular-footed: left foot forward.
export const RIDE: Pose = {
  hips: [0.13, 0.72, -0.1], hipFront: [-1, 0, 0.45], hipUp: [-0.32, 1, 0.12],
  chestFront: [-0.75, -0.25, 0.8], chestUp: [-0.42, 1, 0.2], look: [-0.12, -0.06, 1],
  handL: { pos: [-0.2, 1.08, 0.66], elbow: [0.5, -0.6, -0.4], fingers: [-0.25, 0.05, 1], palm: [-0.2, -1, 0.1], curl: LOOSE },
  handR: { pos: [-0.3, 1.12, -0.5], elbow: [0.4, -0.7, -0.6], fingers: [-0.7, 0.15, -0.6], palm: [-0.2, -1, 0.1], curl: LOOSE },
  footL: { pos: [0.06, 0.16, FRONT], knee: [-0.75, 0.2, 0.7], toes: [-0.8, 0, 0.6], sole: [0, 1, 0] },
  footR: { pos: [0.09, 0.16, REAR], knee: [-1, 0.2, 0.25], toes: [-1, 0, 0.05], sole: [0, 1, 0] },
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
export function wadePose(bed: number, stride: number, pace: number, float: number, time: number): Pose {
  const a = stride * Math.PI * 2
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

/** Metres to a stride, two steps, at this speed: walking, then opening out into a run. */
export const strideAt = (speed: number) => 1.45 + 1.35 * Math.min(1, Math.max(0, (speed - 1.8) / 3.2))

/** One leg of a run, `t` from the moment the foot lands: under him, off the toes, heel up behind, knee through in front. */
const DOWN = 0.33 // of the stride, with that foot on the ground
const SWING: [number, number, number, number][] = [ // when, height, along, how far the toes hang
  [0, 0.15, -0.54, 0.8], [0.22, 0.40, -0.62, 1.4], [0.45, 0.47, -0.24, 1.1], [0.7, 0.36, 0.26, 0.35], [0.88, 0.19, 0.43, -0.1], [1, 0.085, 0.36, 0],
]
function runLeg(s: 1 | -1, t: number, bed: number, deep: number): Foot {
  let y: number, z: number, hang: number
  if (t < DOWN) {
    const u = t / DOWN
    z = 0.36 - 0.9 * u
    const off = Math.max(0, (u - 0.62) / 0.38)
    y = 0.085 + 0.065 * off * off
    hang = 0.8 * off * off
  } else {
    const u = (t - DOWN) / (1 - DOWN)
    const k = Math.min(SWING.length - 2, lastBefore(SWING, u))
    const v = (u - SWING[k][0]) / (SWING[k + 1][0] - SWING[k][0])
    const e = v * v * (3 - 2 * v) * 0.5 + v * 0.5
    ;[y, z, hang] = [1, 2, 3].map((i) => SWING[k][i] + (SWING[k + 1][i] - SWING[k][i]) * e)
    y += deep * 0.12 * Math.sin(Math.PI * u) // knees up to clear the water
  }
  return { pos: [s * 0.085, bed + y, z], knee: [s * 0.08, 0.1, 1], toes: [s * 0.1, -hang, 1 - 0.55 * Math.max(0, hang)], sole: [0, 1, Math.max(0, hang) * 0.9] }
}

/** Running down the sand with the board under one arm. `t` is how far through a stride he is. */
export function runPose(bed: number, t: number): Pose {
  const deep = Math.min(1, -Math.min(0, bed))
  const a = t * Math.PI * 2
  // Lowest with a foot under him, highest in the air between steps.
  const y = bed + 0.925 - 0.036 * Math.cos(2 * (a - DOWN * Math.PI))
  const twist = Math.sin(a + 0.55) // left hip forward as the left foot lands
  const swing = -Math.cos(a - 0.35) // his free arm goes against that leg
  return {
    hips: [0.015 * Math.sin(a - DOWN * Math.PI + Math.PI / 2), y, 0], hipFront: [-0.16 * twist, 0, 1], hipUp: [0.05 * Math.cos(a - DOWN * Math.PI), 1, 0.22],
    chestFront: [0.13 * twist + 0.04, -0.24, 1], chestUp: [0.03, 1, 0.29], look: [0, 0.02, 1],
    handL: { pos: [0.27 - 0.07 * Math.max(0, swing), y + 0.13 + 0.10 * swing, 0.10 + 0.25 * swing], elbow: [0.45, -0.25, -1], fingers: [-0.2, 0.25 + 0.4 * swing, 1], palm: [-1, 0, 0.1], curl: [0.4, 0.55, 0.6, 0.62, 0.62] },
    handR: { pos: [-0.36, y - 0.17, 0.09], elbow: [-1, 0.1, -0.6], fingers: [0.45, -1, 0.15], palm: [1, 0.35, 0], curl: [0.5, 0.7, 0.7, 0.7, 0.7] },
    footL: runLeg(1, t % 1, bed, deep), footR: runLeg(-1, (t + 0.5) % 1, bed, deep), smile: 0.25,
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
