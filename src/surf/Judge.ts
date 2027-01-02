import { clamp, smoothstep } from '../core/math.ts'
import type { Air, SurfPhysics } from './SurfPhysics.ts'

export type Trick = 'bottom' | 'top' | 'cutback' | 'barrel' | 'air'
export type Move = { trick: Trick; points: number; /** seconds in the barrel, or in the air */ time?: number }
/** What the judges say of one wave. */
export type Card = { score: number; turns: number; barrel: number; /** longest time in the air */ air: number; moves: Move[] }

/** A swing of the board smaller than this is steering, not a turn. In radians. */
const SWING = 0.7
const WORTH = { bottom: 0.45, top: 0.95, cutback: 1.3 }

/**
 * Scores a wave out of ten the way a contest does: for turns made hard, fast and close to the breaking part, for time
 * in the barrel, and for the size of the wave. It only watches what the board really does, so there is nothing to
 * press for points.
 */
export class Judge {
  onMove: (m: Move) => void = () => {}
  private points = 0
  private moves: Move[] = []
  private swing = 0 // how far the board has come round, one way, without stopping
  private hardest = 0 // how much the best moment of this swing deserves
  private last = 0
  private tube = 0
  private best = 0 // longest barrel
  private riding = false
  private flight = 0
  private air = 0 // longest

  /** The score as it stands. The first points come easily; a ten hardly ever comes at all. */
  get score() {
    return Math.round(100 * (1 - Math.exp(-this.points / 6))) / 10
  }

  /** Seconds in the barrel he is in now. */
  get inBarrel() {
    return this.tube
  }

  /** Once per step. */
  watch(surf: SurfPhysics, dt: number) {
    if (surf.mode !== 'stand') return void (this.riding = false)
    const { wave } = surf
    if (!this.riding) this.begin(surf)
    if (surf.aloft) {
      // Nothing counts until he has landed it.
      this.flight = surf.air.time
      this.swing = this.hardest = 0
      this.last = (wave?.side ?? 1) * surf.heading
      return
    }
    if (this.flight) this.landed(surf.air)
    if (!wave) return
    const { side, face, size } = wave
    // The nearer the breaking lip, the more it counts. Out on the shoulder it is worth little.
    const critical = 1 - smoothstep(0.5, 9, face)
    const big = clamp(size / 2, 0.6, 1.6)
    this.points += dt * 0.16 * critical * big * smoothstep(3, 7, surf.speed)

    if (surf.inBarrel) {
      this.tube += dt
      this.points += dt * 0.95 * big
    } else if (this.tube) this.leaveBarrel()

    const line = side * surf.heading
    const by = line - this.last
    this.last = line
    if (by * this.swing < 0 || Math.abs(surf.turn) < 0.12) {
      this.finish(line)
      this.swing = this.hardest = 0
    }
    this.swing += by
    this.hardest = Math.max(this.hardest, (0.35 + 0.65 * critical) * big * smoothstep(2.5, 8, surf.speed))
  }

  /** The ride is over. A fall throws away what he was in the middle of, and a little more. */
  close(fell: boolean): Card {
    if (this.tube) fell ? (this.tube = 0) : this.leaveBarrel()
    if (fell) this.points *= 0.75
    const { score, moves, best } = this
    this.riding = false
    return { score, moves, barrel: best, air: this.air, turns: moves.filter((m) => m.trick !== 'barrel' && m.trick !== 'air').length }
  }

  private begin(surf: SurfPhysics) {
    this.riding = true
    this.points = 0.35 // for getting to his feet
    this.moves = []
    this.swing = this.hardest = this.tube = this.best = this.flight = this.air = 0
    this.last = (surf.wave?.side ?? 1) * surf.heading
  }

  private landed({ time, high, spin }: Air) {
    this.flight = 0
    if (time < 0.35) return
    const again = this.moves.filter((m) => m.trick === 'air').length
    this.air = Math.max(this.air, time)
    this.add({ trick: 'air', points: (0.7 + 0.9 * clamp(high, 0, 2.5) + 0.35 * clamp(Math.abs(spin) / Math.PI, 0, 3)) * 0.5 ** again, time })
  }

  private leaveBarrel() {
    // Brushing under the lip is not a barrel.
    if (this.tube > 0.5) this.add({ trick: 'barrel', points: 0.6, time: this.tube })
    this.best = Math.max(this.best, this.tube)
    this.tube = 0
  }

  private finish(line: number) {
    if (Math.abs(this.swing) < SWING || this.hardest < 0.15) return
    // Up the face from the bottom; down it again from the top; or right round, back towards the white water.
    const trick = this.swing > 0 ? 'bottom' : line < 0.15 ? 'cutback' : 'top'
    const again = this.moves.filter((m) => m.trick === trick).length
    const far = clamp(Math.abs(this.swing) / 1.3, 0.6, 1.4)
    this.add({ trick, points: WORTH[trick] * this.hardest * far * 0.55 ** again })
  }

  private add(m: Move) {
    this.points += m.points
    this.moves.push(m)
    this.onMove(m)
  }
}
