// The seabed and beach profile, once for the CPU and once for shaders. Keep the two in step.
export const SHORE_Z = 104 // where still water meets the sand

export function sandHeight(x: number, z: number) {
  const s = z - SHORE_Z
  const cusp = Math.sin(x * 0.11 + 1) * 0.35 + Math.sin(x * 0.043) * 0.5
  const sea = s * 0.029
  const beach = 1.9 * (1 - Math.exp(-Math.max(s, 0) * 0.052)) + Math.max(s, 0) * 0.008
  return (s < 0 ? sea : beach) + cusp * 0.12 * Math.exp(-(s * s) / 220)
}

export const sandGLSL = /* glsl */ `
  float sandHeight(vec2 p) {
    float s = p.y - ${SHORE_Z.toFixed(1)};
    float cusp = sin(p.x * 0.11 + 1.0) * 0.35 + sin(p.x * 0.043) * 0.5;
    float up = max(s, 0.0);
    float h = s < 0.0 ? s * 0.029 : 1.9 * (1.0 - exp(-up * 0.052)) + up * 0.008;
    return h + cusp * 0.12 * exp(-(s * s) / 220.0);
  }`

export const noiseGLSL = /* glsl */ `
  float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * vnoise(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p; a *= 0.5; }
    return v;
  }`
