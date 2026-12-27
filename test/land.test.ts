import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { unpack } from '../src/world/landfile.ts'

const [W, H] = [1120, 720]
const raw = gunzipSync(readFileSync(new URL('../public/land.dat', import.meta.url)))
const land = unpack(raw, W, H)
const at = (x: number, z: number) => land[Math.floor((z + 160) / 2.5) * W + Math.floor((x + 1400) / 2.5)]

test('the island file holds mountains, and a mark for what can be seen', () => {
  assert.equal(raw.length, W * H * 2 + (W * H) / 4)
  let peak = 0
  for (const y of land) {
    assert.ok(y >= 0 && y < 500)
    peak = Math.max(peak, y)
  }
  assert.ok(peak > 250, `highest is ${peak} m`)
})

test('no hill stands in the bay, where the surfing is', () => {
  for (let x = -185; x <= 185; x += 5) for (let z = -155; z <= 120; z += 5) assert.equal(at(x, z), 0, `at ${x}, ${z}`)
})
