export const flags = new URLSearchParams(location.search)

/** ?full holds the picture at its best, for taking photographs. */
export const full = flags.has('full')
export const touch = matchMedia('(pointer: coarse)').matches

/** What the browser says is doing the drawing. Some will not say. */
function card() {
  const gl = document.createElement('canvas').getContext('webgl2')
  const ext = gl?.getExtension('WEBGL_debug_renderer_info')
  const name = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : ''
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return name
}
const name = full ? '' : card()
/** No real graphics card at all. Also for trying that out, with ?low. */
export const low = flags.has('low') || /swiftshader|llvmpipe|software|basic render/i.test(name)
/** One built into the processor, sharing its memory: everything works, but less of it. */
const modest = !low && !touch && /\bintel\b.*(hd|uhd|iris)|uhd graphics|radeon(\(tm\))? (vega \d+ )?graphics|mali|adreno|powervr/i.test(name) && !/\barc\b/i.test(name)

/** How much to draw. One place, so a settings menu can take over later. */
export const quality = {
  sky: { cube: low ? 256 : touch || modest ? 512 : 1024, width: low ? 1024 : touch ? 1536 : modest ? 2048 : 3072, steps: low ? 50 : touch ? 80 : modest ? 90 : 130 },
  samples: low ? 0 : modest ? 2 : 4,
  ocean: low ? 0.5 : touch ? 0.7 : modest ? 0.8 : 1,
  ripples: low || touch || modest ? 128 : 256, // waves across each patch of wind sea
  puffs: touch ? 700 : 1500,
  trees: low ? 9000 : touch ? 11000 : modest ? 17000 : 26000,
  land: low ? 0.6 : touch ? 0.7 : 1,
  palms: touch ? 55 : 95,
  tufts: touch ? 700 : 1700,
  shafts: low ? 8 : touch ? 18 : modest ? 16 : 24, // steps through the water when under it
  blur: !low && !touch,
  locks: low ? 5 : touch ? 7 : 11,
  shadow: low || touch || modest ? 1024 : 2048,
  dpr: Math.min(devicePixelRatio, touch ? 1.5 : 2),
  pixels: low ? 0.9e6 : touch ? 1.1e6 : modest ? 1.5e6 : 2.6e6, // more than this costs a lot and shows very little
}
