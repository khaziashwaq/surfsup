import assert from 'node:assert/strict'
import test from 'node:test'
import { Campaign, LEVELS, levelAt, timesFor } from '../src/game/levels.ts'

test('every level asks for more than the last, and it never ends', () => {
  for (let n = 2; n < 30; n++) assert.ok(levelAt(n).need > levelAt(n - 1).need, `level ${n}`)
  assert.equal(LEVELS[0].sharks, 0)
  assert.ok(levelAt(25).name && levelAt(25).sharks > 0)
})

test('one decent wave finishes the first level, and only one level at a time', () => {
  const c = new Campaign()
  assert.ok(c.ride(4.2, false, false).up)
  assert.equal(c.level, 2)
  const far = new Campaign()
  far.ride(10, true, false)
  assert.equal(far.level, 2)
  assert.ok(far.points < far.now.need / 2)
})

test('finishing on his feet builds a streak that pays more, and a fall ends it', () => {
  const c = new Campaign(9)
  const first = c.ride(5, false, false).won
  const second = c.ride(5, false, false).won
  assert.equal(first, 500)
  assert.equal(second, 750)
  assert.equal(timesFor(50), 3)
  const fell = c.ride(5, false, true)
  assert.ok(fell.won < 500)
  assert.equal(c.times, 1)
})

test('bonuses belong to the wave they were won on, and a giant pays double', () => {
  const c = new Campaign(9)
  c.bonus(200)
  assert.equal(c.worth(3, false), 500)
  assert.equal(c.worth(3, true), 1000)
  c.ride(3, false, true)
  assert.equal(c.worth(3, false), 300)
})

test('the last board gone starts the level again, never an earlier one', () => {
  const c = new Campaign(5, 1000)
  assert.equal(c.knocked(), false)
  assert.equal(c.ride(1, false, true).out, false)
  assert.equal(c.boards, 1)
  assert.equal(c.knocked(), true)
  assert.deepEqual([c.level, c.points, c.boards], [5, 0, 3])
})

test('on the first two levels falling costs nothing but the streak', () => {
  const c = new Campaign(1, 100)
  for (let i = 0; i < 20; i++) assert.equal(c.knocked(), false)
  assert.equal(c.points, 100)
})

test('a spoiled save does not break it', () => {
  const c = new Campaign(NaN, NaN)
  assert.deepEqual([c.level, c.points], [1, 0])
  assert.ok(new Campaign(2, 99999).points < levelAt(2).need)
})
