import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openFace, OceanField } from '../src/ocean/OceanField.ts'
import { Slice } from '../src/ocean/lip.ts'
import { TROPICAL } from '../src/world/destinations.ts'

/** The sea once a wave has begun to throw, and a place along it where the lip is well over. */
function throwing() {
  const sea = new OceanField(TROPICAL.swells, TROPICAL.surf, () => 0.5)
  for (let i = 0; i < 90 * 60; i++) {
    sea.step(1 / 60, 0)
    const wave = sea.breakers.find((b) => sea.size(b) > 2 && b.out > 4)
    if (!wave) continue
    let x = wave.peakX
    while (openFace(wave, x) < -2) x += 0.05
    return { sea, wave, x }
  }
  throw new Error('no wave broke')
}

test('a breaking wave has a roof with air under it, and open sea has none', () => {
  const { sea, wave, x } = throwing()
  const slice = new Slice()
  slice.cut(sea, x, wave.z + 2, 0)
  assert.ok(slice.cuts)
  let tube = false
  for (let out = 0.5; out < 5; out += 0.1) {
    // Dry, with water above it and below it.
    for (let y = 0.3; y < 3; y += 0.1) {
      const z = wave.z + out
      if (!slice.wet(z, y) && slice.wet(z, y + 0.1)) tube = true
    }
  }
  assert.ok(tube)
  slice.cut(sea, x, wave.z + 40, 0)
  assert.ok(!slice.cuts)
})

test('from anywhere near the lip the way out leads to clear air', () => {
  const { sea, wave, x } = throwing()
  const slice = new Slice()
  slice.cut(sea, x, wave.z + 2, 0)
  let moved = 0
  for (let out = 0.8; out < 3; out += 0.1) {
    for (let y = 1; y < 3.4; y += 0.1) {
      const from = { z: wave.z + out, y }
      const to = slice.way(from.z, from.y)
      if (!to) continue // too deep in the wave to get out of
      assert.ok(!slice.wet(to.z, to.y) && slice.gap(to.z, to.y) >= 0.2)
      if (to.z !== from.z || to.y !== from.y) moved++
    }
  }
  assert.ok(moved > 20, `${moved}`)
})
