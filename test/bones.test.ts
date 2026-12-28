import assert from 'node:assert/strict'
import test from 'node:test'
import { G, type Vec3 } from '../src/core/math.ts'
import { Bones, type Bone } from '../src/surf/Bones.ts'

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
const chain = (n: number): Bone[] => Array.from({ length: n }, (_, i) => ({
  up: i - 1, joint: v(0.3 * i, 1, 0.05 * i), centre: v(0.3 * i + 0.15, 1, 0.05 * i + 0.02), mass: 3 + i, along: v(1, 0, 0), round: 0.004, across: 0.03,
}))
const cross = (a: Vec3, b: Vec3) => v(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x)

/** Momentum, spin about the common centre of mass, and energy, worked out bone by bone and not by the solver. */
function sums(b: Bones) {
  const p = v(0, 0, 0), l = v(0, 0, 0), c = v(0, 0, 0)
  let energy = 0
  const q = b.links.map((k) => {
    const s = cross(k.w, k.c)
    const u = b.speed(k, k.c, v(0, 0, 0))
    assert.ok(Math.abs(u.x - k.v.x - s.x) < 1e-9)
    return { m: k.mass, at: v(k.at.x + k.c.x, k.at.y + k.c.y, k.at.z + k.c.z), u, k }
  })
  for (const { m, at, u } of q) { p.x += m * u.x; p.y += m * u.y; p.z += m * u.z; c.x += m * at.x / b.mass; c.y += m * at.y / b.mass; c.z += m * at.z / b.mass }
  for (const { m, at, u, k } of q) {
    const s = cross(v(at.x - c.x, at.y - c.y, at.z - c.z), v(m * u.x, m * u.y, m * u.z))
    const { x, y, z, w } = k.rot
    const e = v(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y)) // its long axis now
    const along = e.x * k.w.x + e.y * k.w.y + e.z * k.w.z
    const i = (o: number, a: number) => k.across * o + (k.round - k.across) * along * a
    const h = v(i(k.w.x, e.x), i(k.w.y, e.y), i(k.w.z, e.z))
    l.x += s.x + h.x; l.y += s.y + h.y; l.z += s.z + h.z
    energy += 0.5 * m * (u.x ** 2 + u.y ** 2 + u.z ** 2) + 0.5 * (h.x * k.w.x + h.y * k.w.y + h.z * k.w.z) + m * G * at.y
  }
  return { p, l, c, energy }
}
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a}, expected ${b}`)

test('thrown into the air, only gravity changes how the whole of him moves', () => {
  const b = new Bones(chain(5))
  b.links.forEach((l, i) => (l.w = v(i, 2 - i, 1.5 * Math.sin(i))))
  b.links[0].v = v(2, 3, 0)
  b.settle()
  const a = sums(b)
  const dt = 1 / 4000
  for (let i = 0; i < 4000; i++) {
    b.begin()
    // Muscles working hard against each other must not move him either.
    for (const l of b.links) if (l.up >= 0) l.pull = v(0.6 * Math.sin(i / 300), 0.3 * Math.cos(i / 200), -0.5 * Math.cos(i / 500))
    b.step(dt)
  }
  const z = sums(b)
  near(z.c.x, a.c.x + a.p.x / b.mass, 0.003, 'drift')
  near(z.c.y, a.c.y + a.p.y / b.mass - G / 2, 0.005, 'fall')
  near(z.p.y, a.p.y - b.mass * G, 0.1, 'momentum')
  for (const k of ['x', 'y', 'z'] as const) near(z.l[k], a.l[k], 0.02, `spin about ${k}`)
})

test('with loose joints and no muscle, no energy comes from nowhere', () => {
  const b = new Bones(chain(4))
  b.links.forEach((l, i) => (l.w = v(1, i, 2 - i)))
  b.settle()
  const a = sums(b).energy
  for (let i = 0; i < 8000; i++) { b.begin(); b.step(1 / 8000) }
  near(sums(b).energy, a, Math.abs(a) * 0.002, 'energy')
})

test('a hanging rod swings at the speed the textbook gives', () => {
  const m = 2, len = 0.8
  const b = new Bones([{ up: -1, joint: v(0, 0, 0), centre: v(0, -len / 2, 0), mass: m, along: v(0, 1, 0), round: 1e-4, across: m * len * len / 12 }])
  b.links[0].rot = { x: 0, y: 0, z: Math.sin(0.025), w: Math.cos(0.025) }
  b.settle()
  const dt = 1 / 2000
  const flips: number[] = []
  let was = 1
  for (let i = 0; i < 8000; i++) {
    b.begin()
    const l = b.links[0]
    const k = 4e6, d = 8000
    b.push(l, v(0, 0, 0), -k * l.at.x - (d + k * dt) * l.v.x, -k * l.at.y - (d + k * dt) * l.v.y, -k * l.at.z - (d + k * dt) * l.v.z, dt * (d + k * dt))
    b.step(dt)
    if (Math.sign(l.rot.z) !== was) { was = Math.sign(l.rot.z); flips.push(i * dt) }
  }
  near((flips.at(-1)! - flips[0]) / (flips.length - 1) * 2, 2 * Math.PI * Math.sqrt((2 * len) / (3 * G)), 0.004, 'period')
})

test('very stiff muscles hold steady at game speed, and weak ones cannot do more than they can', () => {
  for (const most of [Infinity, 5]) {
    const b = new Bones(chain(5))
    const dt = 1 / 120
    let droop = 0
    for (let i = 0; i < 240; i++) {
      b.begin()
      const o = b.links[0]
      const k = 1e5, d = 5000
      b.push(o, v(0, 0, 0), -k * o.at.x - (d + k * dt) * o.v.x, k * (1 - o.at.y) - (d + k * dt) * o.v.y, -k * o.at.z - (d + k * dt) * o.v.z, dt * (d + k * dt))
      b.twist(o, -2e5 * o.rot.x - 3e3 * o.w.x, -2e5 * o.rot.y - 3e3 * o.w.y, -2e5 * o.rot.z - 3e3 * o.w.z, dt * (3e3 + 1e5 * dt))
      for (const l of b.links) if (l.up >= 0) {
        const p = b.links[l.up]
        // Straight in line with the one before.
        const kp = 4000, kd = 200, e = v(2 * (p.rot.x - l.rot.x), 2 * (p.rot.y - l.rot.y), 2 * (p.rot.z - l.rot.z))
        l.pull = v(kp * e.x - (kd + kp * dt) * (l.w.x - p.w.x), kp * e.y - (kd + kp * dt) * (l.w.y - p.w.y), kp * e.z - (kd + kp * dt) * (l.w.z - p.w.z))
        l.give = dt * (kd + kp * dt)
        l.most = most
      }
      b.step(dt)
      droop = Math.max(droop, b.links[0].at.y - b.links[4].at.y)
    }
    const end = b.links[4]
    if (most === Infinity) near(droop, 0.03, 0.06, 'held out straight')
    else assert.ok(droop > 0.6, `hangs down: ${droop}`)
    assert.ok(Math.hypot(end.v.x, end.v.y, end.v.z) < (most === 5 ? 6 : 0.01), 'steady')
    assert.ok(b.links.every((l) => l.up < 0 || l.effort <= most + 1e-9))
  }
})
