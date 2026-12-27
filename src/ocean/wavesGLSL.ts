import * as THREE from 'three'
import { SWELL_FADE, type OceanField } from './OceanField'

export const MAX_WAVES = 5
export const MAX_SWELLS = 6

/** Everything a shader needs to know about where the breaking waves are. */
export const wavesGLSL = /* glsl */ `
  uniform vec4 uWaves[${MAX_WAVES}]; // z, peakX, out, size
  uniform float uTime;
  float openFace(vec4 w, float x) { float dx = x - w.y; return sqrt(dx * dx + 4.0) - 2.0 - w.z; }
  float sech2(float v) { float c = 1.0 / cosh(clamp(v, -18.0, 18.0)); return c * c; }
`

/**
 * The same surface as OceanField, plus what only the eye needs: the thrown lip and tumbling white water.
 * g is where a patch of water rests; the result is where it is now. Needs wavesGLSL and noiseGLSL.
 */
export const surfaceGLSL = /* glsl */ `
  uniform vec4 uSwells[${MAX_SWELLS}]; // direction x wavenumber, height, sideways reach
  uniform float uSwellTime; uniform vec2 uSwellEye;
  vec3 waveSurface(vec2 g, out float rise, out float lipOut) {
    vec3 p = vec3(g.x, 0.0, g.y);
    rise = 0.0; lipOut = 0.0;
    float deep = 1.0 - smoothstep(${SWELL_FADE[0].toFixed(1)}, ${SWELL_FADE[1].toFixed(1)}, g.y), away = length(g - uSwellEye);
    if (deep > 0.0) for (int i = 0; i < ${MAX_SWELLS}; i++) {
      vec4 s = uSwells[i];
      if (s.z <= 0.0) continue;
      float k = length(s.xy), ph = dot(s.xy, g) - sqrt(9.81 * k) * uSwellTime;
      // Short waves fade out where the grid is too coarse to hold them.
      float amt = deep * (1.0 - smoothstep(25.0, 55.0, away * k));
      p.xz -= s.xy / k * s.w * sin(ph) * amt;
      p.y += s.z * cos(ph) * amt;
    }
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWaves[i];
      if (w.w <= 0.0) continue;
      float d = openFace(w, g.x), shoulder = smoothstep(0.0, 30.0, d), broken = 1.0 - smoothstep(-10.0, -4.0, d);
      float A = w.w * (1.0 - 0.45 * shoulder) * (1.0 - 0.4 * broken), L = mix(1.35, 4.5, shoulder);
      float u = g.y - w.x, f = sech2(u / (u > 0.0 ? L : L * 1.8)), tr = (u - 2.4 * L) / L;
      p.y += A * (f - 0.16 * exp(-tr * tr));
      float keep = smoothstep(-12.0, -7.0, d);
      p.z += A * keep * 0.22 * (1.0 - smoothstep(0.5, 9.0, d)) * f * f;

#ifndef SIM_ONLY
      // The lip: the top of the wave throws forward, and falls like a projectile.
      float ragged = (vnoise(vec2(g.x * 1.1, uTime * 0.7)) - 0.5) * 1.3 + (vnoise(vec2(g.x * 4.0, uTime * 1.5)) - 0.5) * 0.4;
      float fly = 1.0 - smoothstep(-5.4, 1.0, d + ragged), lip = smoothstep(0.60, 1.0, f);
      p.z += A * keep * 1.35 * pow(fly, 0.6) * lip;
      p.y -= A * keep * 0.94 * fly * fly * lip * lip;
      lipOut = max(lipOut, lip * keep * smoothstep(0.02, 0.5, fly));

      // White water: a tumbling front, not a smooth hump.
      float white = 1.0 - smoothstep(-8.5, -3.5, d);
      float roll = white * smoothstep(0.08, 0.6, f) * w.w;
      if (roll > 0.001) {
        vec2 q = vec2(g.x, u - uTime * 1.3);
        float b = vnoise(q * 0.9) * 0.55 + vnoise(q * 2.3 + 5.0) * 0.3 + vnoise(q * 5.3 + 9.0) * 0.15;
        p.y += roll * (b - 0.38) * 0.45; p.z += roll * (b - 0.4) * 0.75;
      }
#endif
      rise = max(rise, f * A / 2.0 * (1.0 - broken));
    }
    return p;
  }
`

export const waveUniforms = (field: OceanField): Record<string, THREE.IUniform> => ({
  uWaves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
  uTime: { value: 0 },
  uSwells: {
    value: Array.from({ length: MAX_SWELLS }, (_, i) => {
      const l = field.layers[i]
      return l ? new THREE.Vector4(l.kx, l.kz, l.a, l.q) : new THREE.Vector4()
    }),
  },
  uSwellTime: { value: 0 },
  uSwellEye: { value: new THREE.Vector2() },
})

/** Copies the state of the simulated sea to the GPU. */
export function syncWaves(u: Record<string, THREE.IUniform>, field: OceanField, eye = { x: 0, z: 0 }) {
  u.uSwellTime.value = field.time
  ;(u.uSwellEye.value as THREE.Vector2).set(eye.x, eye.z)
  ;(u.uWaves.value as THREE.Vector4[]).forEach((v, i) => {
    const b = field.breakers[i]
    if (b) v.set(b.z, b.peakX, b.out, field.size(b))
    else v.set(0, 0, 0, 0)
  })
}
