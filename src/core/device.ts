export const flags = new URLSearchParams(location.search)

/** ?low is for machines without a real graphics card, ?full holds the picture at its best. */
export const low = flags.has('low')
export const full = flags.has('full')
export const touch = matchMedia('(pointer: coarse)').matches

/** How much to draw. One place, so a settings menu can take over later. */
export const quality = {
  sky: { cube: low ? 256 : 1024, width: low ? 1024 : touch ? 1536 : 3072, steps: low ? 50 : touch ? 80 : 130 },
  samples: low ? 0 : 4,
  ocean: low ? 0.5 : touch ? 0.7 : 1,
  puffs: touch ? 700 : 1500,
  trees: low ? 9000 : touch ? 11000 : 26000,
  land: low ? 0.6 : touch ? 0.7 : 1,
  palms: touch ? 55 : 95,
  tufts: touch ? 700 : 1700,
  shafts: low ? 8 : touch ? 18 : 24, // steps through the water when under it
  blur: !low && !touch,
  locks: low ? 5 : touch ? 7 : 11,
  dpr: Math.min(devicePixelRatio, touch ? 1.5 : 2),
  pixels: touch ? 1.1e6 : 2.6e6, // more than this costs a lot and shows very little
}
