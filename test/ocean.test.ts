import assert from 'node:assert/strict'
import test from 'node:test'
import { OceanField } from '../src/ocean/OceanField.ts'
import { TROPICAL } from '../src/world/destinations.ts'

function sea(seconds = 0) {
  let n = 7
  const field = new OceanField(TROPICAL.swells, TROPICAL.surf, () => (n = (n * 16807) % 2147483647) / 2147483647)
  field.freshen(0)
  for (let i = 0; i < seconds * 60; i++) field.step(1 / 60, 0)
  return field
}
const points = Array.from({ length: 400 }, (_, i) => ({ x: ((i * 37) % 160) - 80, z: ((i * 53) % 230) - 140 }))

test('a point maps to the patch of water that is really there', () => {
  const s = sea(20)
  const at = { x: 0, y: 0, z: 0 }
  for (const p of points) {
    const r = s.restAt(p.x, p.z)
    // surface() is private: this is the one place that checks its inverse.
    ;(s as unknown as { surface(a: number, c: number, out: object): void }).surface(r.x, r.z, at)
    assert.ok(Math.hypot(at.x - p.x, at.z - p.z) < 0.01, `(${p.x}, ${p.z}) off by ${Math.hypot(at.x - p.x, at.z - p.z)}`)
  }
})

test('normals are unit length, point up, and match the slope', () => {
  const s = sea(20)
  const n = { x: 0, y: 0, z: 0 }
  for (const p of points) {
    s.normal(p.x, p.z, n)
    assert.ok(Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-9)
    assert.ok(n.y > 0)
    const slope = (s.height(p.x, p.z + 0.08) - s.height(p.x, p.z - 0.08)) / 0.16
    assert.ok(Math.abs(-n.z / n.y - slope) < 1e-6)
  }
})

test('water moves up exactly as fast as the surface rises', () => {
  const v = { x: 0, y: 0, z: 0 }
  const dt = 1e-3
  // Open water, away from breaking waves, where nothing is torn or tumbling.
  for (const p of points.filter((p) => p.z < 20)) {
    const s = sea(0)
    s.breakers = []
    s.time = 12
    s.velocity(p.x, p.z, v)
    const h = s.height(p.x, p.z)
    s.time += dt
    // Follow the water as it moves sideways too.
    const rise = (s.height(p.x + v.x * dt, p.z + v.z * dt) - h) / dt
    assert.ok(Math.abs(rise - v.y) < 0.01, `(${p.x}, ${p.z}) ${rise} vs ${v.y}`)
  }
})

test('waves arrive in sets of different sizes', () => {
  const s = sea()
  const sizes = new Map<number, number>()
  for (let i = 0; i < 300 * 30; i++) {
    s.step(1 / 30, 0)
    for (const b of s.breakers) sizes.set(b.id, b.size)
  }
  const all = [...sizes.values()]
  assert.ok(all.length > 15)
  assert.ok(Math.max(...all) - Math.min(...all) > 0.25)
})
