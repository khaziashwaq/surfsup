import assert from 'node:assert/strict'
import test from 'node:test'
import { clamp } from '../src/core/math.ts'
import { DARES, heatOf, rankFor } from '../src/game/dares.ts'
import { Kai, LINES } from '../src/game/kai.ts'
import { OceanField } from '../src/ocean/OceanField.ts'
import { Judge, type Card } from '../src/surf/Judge.ts'
import { SurfPhysics } from '../src/surf/SurfPhysics.ts'
import { TROPICAL } from '../src/world/destinations.ts'

type Style = (t: number, ahead: number, face: number, speed: number) => { angle: number; stall?: boolean; go?: boolean }

/** Rides one wave in the given style and hands in the card. */
function judged(seed: number, style: Style, fell?: boolean): Card {
  let s = seed * 7919
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => (s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32)
  sea.time = seed * 17
  sea.freshen(0)
  const surf = new SurfPhysics(sea, TROPICAL)
  const judge = new Judge()
  let over: boolean | undefined
  surf.onEvent = (e) => {
    if (e.type === 'rideEnd' || (e.type === 'wipeout' && e.ride)) over = e.type === 'wipeout'
  }
  for (let i = 0; i < 80 * 120 && over === undefined; i++) {
    const w = surf.wave
    const riding = surf.mode === 'stand'
    const now = riding && w ? style(surf.modeTime, w.ahead, w.face, surf.speed) : { angle: 0 }
    sea.step(1 / 120, surf.x)
    surf.step(1 / 120, {
      spin: i === 1, pop: surf.caught && !riding, stall: !!now.stall,
      paddle: riding ? !!now.go : surf.mode === 'prone' || (!!w && i > 100 && w.ahead < 13),
      steer: riding ? clamp(((w?.side ?? 1) * now.angle - surf.heading) * 4, -1, 1) : 0,
    })
    judge.watch(surf, 1 / 120)
  }
  return judge.close(fell ?? !!over)
}
const straight: Style = () => ({ angle: 0.85 })
const carving: Style = (t) => ({ angle: 0.7 + 0.75 * Math.sign(Math.sin(t * 2.6)) })
const tube: Style = (_, ahead, face, speed) => ({ angle: clamp(0.95 + (ahead - 1.4) * 0.35, 0.3, 1.45), stall: face > -0.6 && speed > 5 && ahead > 0.9, go: face < -1.8 })
const mean = (style: Style) => [1, 2, 3, 4].reduce((sum, seed) => sum + judged(seed, style).score, 0) / 4

test('turns and barrels score, and just standing there does not', () => {
  const [plain, turns, barrel] = [mean(straight), mean(carving), mean(tube)]
  assert.ok(plain < 3.5, `straight ${plain}`)
  assert.ok(turns > plain + 2, `turns ${turns}`)
  assert.ok(barrel > plain + 3, `barrel ${barrel}`)
  assert.ok(barrel < 10 && turns < 10)
})

test('falling costs points', () => {
  assert.ok(judged(3, carving, true).score < judged(3, carving, false).score)
})

test('dares are ticked by what they ask for, and nothing less', () => {
  const card = (c: Partial<Card>): Card => ({ score: 0, turns: 0, barrel: 0, moves: [], ...c })
  const dare = (id: string) => DARES.find((d) => d.id === id)!
  assert.ok(dare('stand').done({ did: 'stand' }) && !dare('stand').done({ did: 'dive' }))
  assert.ok(dare('barrel').done({ card: card({ barrel: 1 }) }) && !dare('barrel').done({ card: card({}) }))
  assert.ok(!dare('made').done({ card: card({}), distance: 60, fell: true }))
  assert.ok(dare('heat').done({ heat: heatOf([2, 8, 7.5]) }) && !dare('heat').done({ heat: heatOf([14]) - 1 }))
  assert.equal(rankFor(0), 'First timer')
  assert.equal(rankFor(DARES.length), 'Legend')
  assert.equal(new Set(DARES.map((d) => d.id)).size, DARES.length)
})

test('Kai never talks over a line, except to shout, and never repeats one straight away', () => {
  const kai = new Kai()
  assert.ok(kai.say('wait', 0))
  assert.equal(kai.say('good', 1), undefined)
  assert.ok(kai.say('paddle', 1))
  let last = ''
  for (let t = 10; t < 400; t += 5) {
    const line = kai.say('turn', t)!
    assert.notEqual(line, last)
    last = line
  }
  for (const [cue, lines] of Object.entries(LINES)) assert.ok(lines.length && lines.every((l) => l.length < 75), cue)
})

test('a new player has time to read the word and press the key, and may press a little early', () => {
  for (const press of [-0.4, 0.1, 0.7, 1.1]) for (const seed of [1, 2, 3, 4]) {
    let s = seed * 7919
    const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => (s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32)
    sea.time = seed * 17
    sea.freshen(0)
    const surf = new SurfPhysics(sea, TROPICAL)
    let end = ''
    surf.onEvent = (e) => (end ||= e.type)
    // Once to learn when the wave takes him, and once to press that much before or after.
    const caughtAt = when(seed)
    for (let i = 0; i < 80 * 120 && !end; i++) {
      const w = surf.wave
      sea.step(1 / 120, surf.x)
      surf.step(1 / 120, { spin: i === 1, pop: i === caughtAt + Math.round(press * 120), steer: 0, paddle: surf.mode === 'prone' || (!!w && i > 100 && w.ahead < 13) })
    }
    assert.equal(end, 'stand', `pressed ${press} s after, wave ${seed}`)
  }
})

function when(seed: number) {
  let s = seed * 7919
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => (s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32)
  sea.time = seed * 17
  sea.freshen(0)
  const surf = new SurfPhysics(sea, TROPICAL)
  for (let i = 0; i < 80 * 120; i++) {
    const w = surf.wave
    sea.step(1 / 120, surf.x)
    surf.step(1 / 120, { spin: i === 1, pop: false, steer: 0, paddle: surf.mode === 'prone' || (!!w && i > 100 && w.ahead < 13) })
    if (surf.caught) return i
  }
  throw new Error('no wave')
}
