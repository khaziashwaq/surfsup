import type { Vec3 } from '../core/math.ts'

/** The shape of the board, in its own space: y up, z towards the nose. Drawn from this, and stood on. */
export const DECK = 0.075 // how high the deck is, mid-board
export const LENGTH = 1.22 // from the middle to either end
export const halfWidth = (t: number) => 0.285 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t + 0.04) / 1.04, 2.6)), t > 0 ? 0.62 : 0.42)
export const rocker = (t: number) => (t > 0 ? 0.15 * t ** 3 : 0.045 * t * t)

/** How high the top of the board is at a point on it, and how far out its rail; undefined beyond its edge. */
export function deckAt(x: number, z: number) {
  const t = z / LENGTH
  if (Math.abs(t) >= 1) return undefined
  const w = halfWidth(t) + 0.002
  const c = Math.abs(x) / w
  if (c >= 1) return undefined
  const s = Math.sqrt(1 - c ** (2 / 0.62))
  const th = 0.04 * Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 5)) + 0.004
  return { top: s ** 0.8 * th * (1 - 0.18 * c * c) + rocker(t) + DECK - 0.04, rail: w }
}

/** How far a ball at `p` is into the board, and which way is out. Returns 0 when it is clear. */
export function into(p: Vec3, radius: number, out: Vec3) {
  const t = p.z / LENGTH
  if (Math.abs(t) >= 1) return 0
  const w = halfWidth(t) + 0.002
  const rail = w + radius * 0.8 - Math.abs(p.x)
  if (rail <= 0) return 0
  const c = Math.min(Math.abs(p.x) / w, 0.96)
  const s = Math.sqrt(1 - c ** (2 / 0.62)) ** 0.8
  const th = 0.04 * Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 5)) + 0.004
  const mid = rocker(t) + DECK - 0.04
  const top = mid + s * th * (1 - 0.18 * c * c) + radius - p.y
  const bottom = p.y + radius - (mid - s * th * 0.85)
  if (top <= 0 || bottom <= 0) return 0
  out.x = out.y = out.z = 0
  const least = Math.min(top, bottom, rail)
  if (least === top) out.y = 1
  else if (least === bottom) out.y = -1
  else out.x = Math.sign(p.x)
  return least
}
