/**
 * Browsers report frame times that wobble by a few milliseconds while the screen refreshes like clockwork.
 * Moving things by the raw times makes them tremble, so this hands out even steps and pays back the difference slowly.
 */
export class Pace {
  private even = 1 / 60
  private owed = 0

  next(delta: number) {
    if (delta > this.even * 1.7 || delta < this.even * 0.3) {
      // A frame really was dropped, or the refresh rate changed: follow the clock, and adjust quickly.
      this.even += (Math.min(delta, 0.1) - this.even) * 0.12
      this.owed = 0
      return delta
    }
    this.even += (delta - this.even) * 0.03
    this.owed += delta - this.even
    const back = this.owed * 0.05
    this.owed -= back
    return this.even + back
  }
}

/** Chooses how sharp the picture can be. Drops within half a second when frames run late, and climbs back with care. */
export class Sharpness {
  scale = 1
  private times: number[] = []
  private good = 0
  private ceiling = 1

  /** Give it every frame's time. Returns true when `scale` has changed. */
  frame(delta: number) {
    this.times.push(delta)
    if (this.times.length < 24) return false
    // Two frames in three must be on time. The middle one alone would hide every second frame being late.
    const mid = this.times.sort((a, b) => a - b)[16]
    this.times = []
    if (mid > 0.021 && this.scale > 0.5) {
      this.ceiling = Math.max(0.5, this.scale - 0.04)
      this.scale = Math.max(0.5, this.scale * Math.min(0.92, Math.max(0.7, Math.sqrt(0.0165 / mid))))
      this.good = 0
      return true
    }
    this.good = mid < 0.0185 ? this.good + 1 : 0
    // Never back to a level that was already too much.
    if (this.good < 12 || this.scale * 1.08 > this.ceiling) return false
    this.good = 0
    this.scale *= 1.08
    return true
  }
}

/** How sharp the picture is now, as a share of the best, for showing in the corner. */
export const picture = { sharp: 1 }
