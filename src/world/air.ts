import { shared } from './light'

const time = { value: 0 }
/** Everything the land's shaders share: light, sky, wind. */
export const outdoors = { ...shared, uClock: time }
export const setWind = (t: number) => (time.value = t)

/** What a kilometre of sea air does to a view, and the shade of passing clouds. Needs noise and `outdoors`. */
export const airGLSL = /* glsl */ `
  uniform samplerCube uSky; uniform float uClock; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol;
  vec3 haze(vec3 col, vec3 p) {
    vec3 v = p - cameraPosition; float d = length(v), up = max(p.y, 1.0) / 240.0; v /= d;
    d *= (1.0 - exp(-up)) / up; // the air thins with height
    vec3 T = exp(-d * vec3(3.4e-4, 4.5e-4, 6.6e-4));
    vec3 air = textureLod(uSky, vec3(v.x, 0.05 + 0.4 * max(v.y, 0.0), v.z), 3.0).rgb;
    air = mix(air, vec3(dot(air, vec3(0.25, 0.6, 0.15))) * vec3(0.98, 1.0, 1.06), 0.45); // salt haze is paler than the sky above it
    return col * T + air * (1.0 - T);
  }
  /** 1 in full sun. The beach stays bright; shadows of clouds slide over the hills behind. */
  float cloudShade(vec3 p) {
    vec2 q = p.xz + p.y * vec2(0.9, -1.4) + uClock * vec2(4.0, 1.5);
    float n = vnoise(q * 0.0031) * 0.62 + vnoise(q * 0.0083 + 4.0) * 0.38;
    return mix(1.0, mix(0.16, 1.0, smoothstep(0.36, 0.55, n)), smoothstep(190.0, 380.0, p.z + p.y));
  }`
