// Makes the island: pushes volcanic peaks up and lets rivers wear them down until ridges and valleys appear.
// node tools/build-land.mjs folder  -> public/land.dat, and folder/light.raw for build-nature.py (sun, sky, gullies)
import { gzipSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
const OUT = process.argv[2]
export const X0 = -1400, Z0 = -160, CELL = 2.5, W = 1120, H = 720
const SUN = [0.5, 0.2118, -0.78] // the same as src/world/light.ts

const mix = (a, b, t) => a + (b - a) * t
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const hash = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y); let f = x - i, g = y - j
  f = f * f * f * (f * (f * 6 - 15) + 10); g = g * g * g * (g * (g * 6 - 15) + 10)
  return mix(mix(hash(i, j), hash(i + 1, j), f), mix(hash(i, j + 1), hash(i + 1, j + 1), f), g)
}
const fbm = (x, y, n = 5) => { let v = 0, a = 0.5; for (let i = 0; i < n; i++) { v += a * noise(x, y); [x, y] = [1.62 * x + 1.18 * y + 7, -1.18 * x + 1.62 * y + 3]; a *= 0.5 } return v / (1 - 0.5 ** n) }

const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 4))
/** Where the hills begin: behind the beach in the bay, out in the sea at the capes. */
const coast = (x) => 152 - 285 * bump(x, -400, 135) - 190 * bump(x, 455, 150) + 90 * sm(650, 1300, Math.abs(x)) + 46 * (fbm(x * 0.012 + 3, 1.7, 4) - 0.5)
const capeness = (x) => Math.max(bump(x, -400, 190), bump(x, 455, 205))
// Peaks [x, z, height, width], and spurs running from them down to the sea.
const PEAKS = [[-430, 880, 1, 250], [110, 1130, 1.25, 230], [345, 960, 0.8, 170], [700, 760, 0.95, 260], [-860, 640, 0.9, 270], [-130, 1330, 0.95, 260], [1080, 1050, 1, 300], [-1180, 1080, 0.9, 300]]
const SPURS = [[-560, 640, -400, 20, 0.42, 120], [640, 560, 455, 60, 0.36, 125], [-240, 760, -170, 330, 0.3, 90], [250, 800, 215, 340, 0.3, 90], [60, 900, 20, 470, 0.22, 80], [-1000, 420, -900, 150, 0.4, 140], [980, 640, 940, 200, 0.4, 150]]
function uplift(x, z) {
  const wx = x + 120 * (fbm(x * 0.004, z * 0.004) - 0.5), wz = z + 120 * (fbm(x * 0.004 + 9, z * 0.004 + 4) - 0.5)
  let u = 0.10 + 0.22 * sm(200, 1000, z)
  for (const [px, pz, h, w] of PEAKS) { const d = Math.hypot(wx - px, wz - pz) / w; u += h * Math.exp(-d * d * 1.3) }
  for (const [ax, az, bx, bz, h, w] of SPURS) {
    const t = Math.min(1, Math.max(0, ((wx - ax) * (bx - ax) + (wz - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)))
    const d = Math.hypot(wx - mix(ax, bx, t), wz - mix(az, bz, t)) / w
    u += h * Math.exp(-d * d * 1.5)
  }
  return u * (0.65 + 0.7 * fbm(x * 0.009 + 20, z * 0.009))
}

/** Rivers cut down in proportion to the water they carry and how steep they run (Braun and Willett's scheme). */
function erode(h, w, d, cell, rounds, keep) {
  const n = w * d, U = new Float32Array(n), rec = new Int32Array(n), len = new Float32Array(n), area = new Float32Array(n), order = new Int32Array(n)
  const first = new Int32Array(n), next = new Int32Array(n), sea = new Uint8Array(n)
  for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
    const x = X0 + (i + 0.5) * cell, z = Z0 + (j + 0.5) * cell, k = j * w + i
    U[k] = uplift(x, z); if (z < coast(x) || i === 0 || i === w - 1 || j === d - 1) { sea[k] = 1; h[k] = 0 }
  }
  const off = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [-1, 1, 1.4142], [1, -1, 1.4142], [-1, -1, 1.4142]]
  for (let r = 0; r < rounds; r++) {
    first.fill(-1)
    for (let k = 0; k < n; k++) {
      rec[k] = k; if (sea[k]) continue
      let best = 0; const i = k % w
      for (const [a, b, l] of off) { if (i + a < 0 || i + a >= w) continue; const q = k + a + b * w; if (q < 0 || q >= n) continue; const s = (h[k] - h[q]) / (l * cell) * (0.86 + 0.28 * hash(k + r * 7, q)); if (s > best) { best = s; rec[k] = q; len[k] = l * cell } }
      if (rec[k] !== k) { next[k] = first[rec[k]]; first[rec[k]] = k }
    }
    let m = 0
    for (let k = 0; k < n; k++) if (rec[k] === k) { let head = m; order[m++] = k; while (head < m) for (let c = first[order[head++]]; c >= 0; c = next[c]) order[m++] = c }
    area.fill(cell * cell)
    for (let i = m - 1; i >= 0; i--) { const k = order[i]; if (rec[k] !== k) area[rec[k]] += area[k] }
    const dt = 1
    for (let i = 0; i < m; i++) {
      const k = order[i]; if (sea[k]) continue
      h[k] += U[k] * dt * 3
      const q = rec[k]; if (q === k) continue
      const f = 0.115 * dt * Math.pow(area[k], 0.44) / len[k]
      h[k] = (h[k] + f * h[q]) / (1 + f)
      const top = h[q] + len[k] * (1.25 + 0.75 * noise(k % w * cell * 0.02, (k / w | 0) * cell * 0.02)) // too steep to stand
      if (h[k] > top) h[k] = top
    }
    // Soil creeps, which rounds the smallest ridges.
    if (r % 2 === 0) for (let j = 1; j < d - 1; j++) for (let i = 1; i < w - 1; i++) { const k = j * w + i; if (!sea[k]) h[k] += keep * (h[k - 1] + h[k + 1] + h[k - w] + h[k + w] - 4 * h[k]) }
  }
  return { area, sea }
}
const up = (a, w, d, W, H) => { const o = new Float32Array(W * H); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const u = Math.min(w - 1.001, Math.max(0, (i + 0.5) * w / W - 0.5)), v = Math.min(d - 1.001, Math.max(0, (j + 0.5) * d / H - 0.5)), a0 = u | 0, b0 = v | 0, k = b0 * w + a0; o[j * W + i] = mix(mix(a[k], a[k + 1], u - a0), mix(a[k + w], a[k + w + 1], u - a0), v - b0) } return o }

console.time('erosion')
let h = new Float32Array((W / 4) * (H / 4)).map(() => Math.random() * 0.5)
let seed = 11; h = h.map(() => (seed = seed * 16807 % 2147483647) / 2147483647)
erode(h, W / 4, H / 4, CELL * 4, 260, 0.03)
h = up(h, W / 4, H / 4, W / 2, H / 2); erode(h, W / 2, H / 2, CELL * 2, 90, 0.03)
h = up(h, W / 2, H / 2, W, H); const { area, sea } = erode(h, W, H, CELL, 34, 0.05)
console.timeEnd('erosion')
let peak = 0; for (const v of h) peak = Math.max(peak, v)
const scale = 430 / peak
const land = new Float32Array(W * H)
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const x = X0 + (i + 0.5) * CELL, z = Z0 + (j + 0.5) * CELL, k = j * W + i, inside = z - coast(x)
  let v = h[k] * scale
  const sx = i && i < W - 1 ? (h[k + 1] - h[k - 1]) * scale / (2 * CELL) : 0, sz = j && j < H - 1 ? (h[k + W] - h[k - W]) * scale / (2 * CELL) : 0
  const steep = sm(0.55, 1.2, Math.hypot(sx, sz))
  // Hard and soft beds of lava stand out as ledges on the steep faces.
  if (inside > 0) v += steep * (3.2 * (fbm(x * 0.05, z * 0.05 + v * 0.02, 4) - 0.5) * 2 + 1.6 * Math.sin(v * 0.34 + 3 * fbm(x * 0.01, z * 0.01)))
  // The sea has bitten cliffs into the capes.
  const c = capeness(x) * sm(330, 60, z)
  v += c * (17 + 16 * fbm(x * 0.02, z * 0.02 + 5)) * sm(0, 13 + 10 * fbm(x * 0.05 + 2, z * 0.05), inside + 14 * (fbm(x * 0.06, z * 0.06 + 1) - 0.5))
  land[k] = inside > -8 ? Math.max(0, v) : 0
}
// Weather takes the knife edge off the crests: whatever stands high above its surroundings crumbles.
{
  const R = 7, wide = new Float32Array(W * H), row = new Float32Array(W * H)
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let s = 0; for (let a = -R; a <= R; a++) s += land[j * W + Math.min(W - 1, Math.max(0, i + a))]; row[j * W + i] = s / (2 * R + 1) }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let s = 0; for (let a = -R; a <= R; a++) s += row[Math.min(H - 1, Math.max(0, j + a)) * W + i]; wide[j * W + i] = s / (2 * R + 1) }
  for (let k = 0; k < W * H; k++) if (land[k] > 0) {
    const i = k % W, j = (k / W) | 0, room = 2.5 + 9 * fbm(i * 0.035, j * 0.035 + 7) ** 1.5, over = land[k] - wide[k]
    if (over > room) land[k] = wide[k] + room + (over - room) * 0.22
  }
}
// One light blur takes the grid out of it.
for (let p = 0; p < 1; p++) { const s = land.slice(); for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) { const k = j * W + i; land[k] = s[k] * 0.4 + (s[k - 1] + s[k + 1] + s[k - W] + s[k + W]) * 0.15 } }

const at = (x, z) => { const u = Math.min(W - 1.001, Math.max(0, x)), v = Math.min(H - 1.001, Math.max(0, z)), a = u | 0, b = v | 0, k = b * W + a; return mix(mix(land[k], land[k + 1], u - a), mix(land[k + W], land[k + W + 1], u - a), v - b) }
console.time('light')
const light = new Uint8Array(W * H * 3), flat = Math.hypot(SUN[0], SUN[2]), climb = SUN[1] / flat, dx = SUN[0] / flat, dz = SUN[2] / flat
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const k = j * W + i, y = land[k] + 1.5
  let sun = 1
  for (let t = 1.5; t < 380 && sun > 0; t += Math.max(1, t * 0.045)) sun = Math.min(sun, (y + t * CELL * climb - at(i + dx * t, j + dz * t)) / (t * CELL * 0.035) * 0.5 + 0.5)
  let sky = 0
  for (let a = 0; a < 12; a++) {
    const cx = Math.cos(a * 0.5236 + 0.2), cz = Math.sin(a * 0.5236 + 0.2); let up = 0
    for (let t = 1.5; t < 200; t *= 1.55) up = Math.max(up, (at(i + cx * t, j + cz * t) - y) / (t * CELL))
    sky += 1 / (1 + up * up)
  }
  light[k * 3] = 255 * Math.max(0, sun); light[k * 3 + 1] = 255 * sky / 12
  light[k * 3 + 2] = sea[k] ? 0 : 255 * Math.min(1, Math.max(0, (Math.log2(area[k]) - 6) / 13))
}
console.timeEnd('light')
writeFileSync(OUT + '/light.raw', light)
writeFileSync(OUT + '/land.raw', Buffer.from(land.buffer))
// Heights in steps of 4 cm, stored as how far each differs from its neighbours, high bytes then low.
const q = new Int32Array(W * H).map((_, k) => Math.round(land[k] * 25)), out = new Uint8Array(W * H * 2)
for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
  const k = j * W + i, a = i ? q[k - 1] : 0, b = j ? q[k - W] : 0, c = i && j ? q[k - W - 1] : 0, r = q[k] - (i && j ? a + b - c : a || b), s = (r << 1) ^ (r >> 31)
  out[k] = s >> 8; out[k + W * H] = s & 255
}
// Which ground, or tree top on it, can be seen from anywhere a surfer can be. The rest is never drawn.
console.time('sight')
const seen = new Uint8Array((W / 2) * (H / 2))
for (let j = 0; j < H; j += 2) for (let i = 0; i < W; i += 2) {
  const x = X0 + (i + 1) * CELL, z = Z0 + (j + 1) * CELL, y = land[j * W + i] + 13
  look: for (const ex of [-185, -90, 0, 90, 185]) for (const ez of [97, 40, -40, -165]) {
    const far = Math.hypot(ex - x, ez - z) / CELL, ux = (ex - x) / CELL / far, uz = (ez - z) / CELL / far, fall = (6 - y) / far
    let open = true
    for (let t = 6; t < far; t += Math.max(2.5, t * 0.05)) { const b = j + uz * t; if (b < 0) break; if (at(i + ux * t, b) > y + fall * t) { open = false; break } }
    if (open) { seen[(j / 2) * (W / 2) + i / 2] = 1; break look }
  }
}
console.timeEnd('sight')
const packed = gzipSync(Buffer.concat([out, seen]), { level: 9 })
writeFileSync(new URL('../public/land.dat', import.meta.url), packed)
console.log('in sight', (100 * seen.reduce((a, b) => a + b) / seen.length).toFixed(0) + '%, peak', Math.max(...PEAKS.map(([x, z]) => at((x - X0) / CELL, (z - Z0) / CELL))).toFixed(0), 'm; land.dat', (packed.length / 1024).toFixed(0), 'KB')
