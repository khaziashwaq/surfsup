import * as THREE from 'three'

const N = 256

/** Random values in a small tiling picture. Reading it is several times cheaper than working noise out per pixel. */
function noiseTexture() {
  const data = new Uint8Array(N * N)
  let s = 7
  for (let i = 0; i < data.length; i++) data[i] = ((s = (s * 16807) % 2147483647) / 2147483647) * 255
  const t = new THREE.DataTexture(data, N, N, THREE.RedFormat)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

export const uNoise = { value: noiseTexture() }

/** Same functions as noiseGLSL in seabed.ts, for fragment shaders. Needs uNoise among the uniforms. */
export const noiseMapGLSL = /* glsl */ `
  uniform sampler2D uNoise;
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    return textureLod(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / ${N}.0, 0.0).r;
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p; a *= 0.5; }
    return v;
  }`
