/** What a day at the beach is like. Each one is harder than the last, and says how. */
export type Level = {
  name: string
  news: string // what is different from the one before
  need: number // points to finish it
  big: number // metres added to every wave
  quick: number // m/s added to how fast they break
  bombs: number // how often a giant turns up, 0 to 1
  sharks: number
  nerve: number // theirs, 0 shy to 1 fearless
  boards: number // how many falls he can afford. 0: as many as he likes
}

export const LEVELS: Level[] = [
  { name: 'First light', news: 'Small, slow waves. Fall as often as you like.', need: 400, big: -0.45, quick: 0, bombs: 0, sharks: 0, nerve: 0, boards: 0 },
  { name: 'Finding your feet', news: 'Bigger waves. Finish on your feet to build a streak.', need: 1000, big: -0.2, quick: 0.2, bombs: 0, sharks: 0, nerve: 0, boards: 0 },
  { name: 'Company', news: 'A shark moves in. You have three boards: each fall costs one.', need: 1600, big: 0, quick: 0.5, bombs: 0, sharks: 1, nerve: 0.1, boards: 3 },
  { name: 'Offshore wind', news: 'Faster waves, and now and then a giant that pays double.', need: 2300, big: 0.1, quick: 0.8, bombs: 0.2, sharks: 1, nerve: 0.25, boards: 3 },
  { name: 'Feeding time', news: 'Two sharks, and they are bolder.', need: 3000, big: 0.15, quick: 1.0, bombs: 0.2, sharks: 2, nerve: 0.4, boards: 3 },
  { name: 'Swell warning', news: 'The swell has arrived. Everything is bigger.', need: 3800, big: 0.45, quick: 1.25, bombs: 0.22, sharks: 1, nerve: 0.45, boards: 3 },
  { name: 'The pack', news: 'Three sharks.', need: 4700, big: 0.4, quick: 1.45, bombs: 0.22, sharks: 3, nerve: 0.55, boards: 3 },
  { name: 'Heavy water', news: 'Tall, fast walls. Do not be late.', need: 5700, big: 0.7, quick: 1.65, bombs: 0.25, sharks: 2, nerve: 0.65, boards: 3 },
  { name: 'Tiger alley', news: 'Four sharks, and none of them are shy.', need: 6800, big: 0.65, quick: 1.8, bombs: 0.25, sharks: 4, nerve: 0.8, boards: 3 },
  { name: 'The big one', news: 'The biggest swell of the year.', need: 7500, big: 1, quick: 1.9, bombs: 0.3, sharks: 3, nerve: 0.9, boards: 3 },
]

/** Counting from 1. After the last it goes on for ever, asking for more each time. */
export function levelAt(n: number): Level {
  const known = LEVELS[n - 1]
  if (known) return known
  const past = n - LEVELS.length
  return { ...LEVELS.at(-1)!, name: `Legend ${past}`, news: 'As hard as it gets. How long can you last?', need: 7500 + 1000 * past, quick: Math.min(2.4, 1.9 + 0.05 * past), sharks: 4, nerve: 1 }
}

/** Points for things done along the way. */
export const BONUS = { shoved: 150, close: 200, dare: 150 }
/** Falling keeps this much of what the wave was worth. */
const KEPT = 0.4

/** How much each ride is worth, for so many finished in a row before it. */
export const timesFor = (streak: number) => 1 + 0.5 * Math.min(streak, 4)

export type Outcome = { won: number; times: number; doubled: boolean; up: Level | undefined; out: boolean }

/** Where he has got to: which level, how many points, how many boards. */
export class Campaign {
  level: number
  points: number
  boards: number
  streak = 0
  /** Bonuses won on the wave he is on. They are only his if he gets off it. */
  private extra = 0

  constructor(level = 1, points = 0) {
    this.level = Math.max(1, Math.floor(level) || 1)
    this.points = Math.max(0, Math.min(points || 0, levelAt(this.level).need - 1))
    this.boards = levelAt(this.level).boards
  }

  get now() {
    return levelAt(this.level)
  }
  get times() {
    return timesFor(this.streak)
  }

  /** What the wave he is on would pay if he finished it now. */
  worth(score: number, bomb: boolean) {
    return Math.round(((score * 100 + this.extra) * this.times * (bomb ? 2 : 1)) / 10) * 10
  }
  bonus(points: number) {
    this.extra += points
  }

  /** The end of a wave. */
  ride(score: number, bomb: boolean, fell: boolean): Outcome {
    const { times } = this
    const won = Math.round((this.worth(score, bomb) * (fell ? KEPT : 1)) / 10) * 10
    this.extra = 0
    const up = this.earn(won)
    this.streak = fell ? 0 : this.streak + 1
    // Going up a level brings new boards, so the fall that did it is free.
    return { won, times, doubled: bomb, up, out: fell && !up ? this.lose() : false }
  }

  /** Knocked off his board while waiting: no wave to pay for it. */
  knocked() {
    this.streak = 0
    return this.lose()
  }

  /** True when that was the last board, and the level starts again. */
  private lose() {
    const { boards } = this.now
    if (!boards || --this.boards > 0) return false
    this.boards = boards
    this.points = 0
    return true
  }

  /** Adds points. Returns the new level if they were enough for one. */
  earn(points: number): Level | undefined {
    this.points += points
    const { need } = this.now
    if (this.points < need) return
    // What is left over gives the next level a head start, but never does it for him.
    const over = this.points - need
    this.level++
    this.points = Math.min(over, Math.round(this.now.need * 0.03) * 10)
    this.boards = this.now.boards
    return this.now
  }
}
