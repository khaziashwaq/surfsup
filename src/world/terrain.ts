import { gunzipSync } from 'three/addons/libs/fflate.module.js'
import { SHORE_Z, sandHeight } from '../ocean/seabed'
import { unpack } from './landfile'
import { clamp, lerp, smoothstep } from '../core/math'

// The island, worn into shape by tools/build-land.mjs, which shares these numbers.
export const GRID = { x: -1400, z: -160, cell: 2.5, w: 1120, h: 720 }
const { w, h, cell } = GRID

let relief: Float32Array | undefined
let sight: Uint8Array

export const landReady = fetch(import.meta.env.BASE_URL + 'land.dat').then(async (r) => {
  if (!r.ok) throw new Error(`land.dat: ${r.status}`)
  const raw = gunzipSync(new Uint8Array(await r.arrayBuffer()))
  relief = unpack(raw, w, h)
  sight = raw.subarray(w * h * 2)
})

/** Hills and mountains only: zero on the beach. */
function hills(x: number, z: number) {
  if (!relief) return 0
  const u = clamp((x - GRID.x) / cell - 0.5, 0, w - 1.001)
  const v = clamp((z - GRID.z) / cell - 0.5, 0, h - 1.001)
  const i = u | 0
  const j = v | 0
  const k = j * w + i
  return lerp(lerp(relief[k], relief[k + 1], u - i), lerp(relief[k + w], relief[k + w + 1], u - i), v - j)
}

/** Can a surfer ever see this ground, or a tree on it? */
export function inSight(x: number, z: number) {
  const i = Math.floor((x - GRID.x) / (cell * 2))
  const j = Math.floor((z - GRID.z) / (cell * 2))
  return i >= 0 && j >= 0 && i < w / 2 && j < h / 2 && sight[(j * w) / 2 + i] > 0
}

export const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
export function noise(x: number, y: number) {
  const i = Math.floor(x)
  const j = Math.floor(y)
  let f = x - i
  let g = y - j
  f = f * f * (3 - 2 * f)
  g = g * g * (3 - 2 * g)
  return lerp(lerp(hash(i, j), hash(i + 1, j), f), lerp(hash(i, j + 1), hash(i + 1, j + 1), f), g)
}

export function landHeight(x: number, z: number) {
  // Storm waves leave a step at the top of the beach, and wind heaps dunes behind it.
  const berm = z > SHORE_Z + 6 ? 0.35 * smoothstep(SHORE_Z + 13, SHORE_Z + 17, z + 1.6 * Math.sin(x * 0.07) + 2 * noise(x * 0.13, 3)) : 0
  const dune = z > 122 ? smoothstep(124, 146, z + 5 * noise(x * 0.05, 8)) * (0.7 + 1.9 * noise(x * 0.06, z * 0.07) + 0.5 * noise(x * 0.21, z * 0.24)) : 0
  return sandHeight(x, z) + berm + dune + hills(x, z)
}
