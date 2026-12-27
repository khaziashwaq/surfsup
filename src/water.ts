import * as THREE from 'three'
import { waveSize, type Wave } from './sim'

const MAX_WAVES = 5

export const SUN = new THREE.Vector3(0.35, 0.22, -1).normalize()

const skyColor = /* glsl */ `
  uniform vec3 uSun;
  vec3 skyColor(vec3 dir) {
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 c = mix(vec3(1.0, 0.70, 0.46), vec3(0.96, 0.62, 0.55), smoothstep(0.0, 0.14, h));
    c = mix(c, vec3(0.28, 0.50, 0.68), smoothstep(0.08, 0.6, h));
    float s = max(dot(dir, uSun), 0.0);
    return c + vec3(1.0, 0.75, 0.4) * (pow(s, 12.0) * 0.28 + smoothstep(0.9985, 0.999, s));
  }`

const noise = /* glsl */ `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { return vnoise(p) * 0.5 + vnoise(p * 2.1 + 7.0) * 0.3 + vnoise(p * 4.3 + 3.0) * 0.2; }`

// The height part matches waveHeight() in sim.ts. The curling lip and foam lumps are
// visual only, and only appear where the wave is breaking.
const vertexShader = /* glsl */ `
  uniform vec4 uWaves[${MAX_WAVES}]; // z, peakX, out, size
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec2 vGrid;
  varying float vRise;
  ${noise}
  vec3 surface(vec2 g, out float rise) {
    vec3 p = vec3(g.x, 0.0, g.y);
    rise = 0.0;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWaves[i];
      if (w.w <= 0.0) continue;
      float dx = g.x - w.y;
      float d = sqrt(dx * dx + 4.0) - 2.0 - w.z;
      float shoulder = smoothstep(0.0, 30.0, d);
      float broken = 1.0 - smoothstep(-10.0, -4.0, d);
      float A = w.w * (1.0 - 0.45 * shoulder) * (1.0 - 0.4 * broken);
      float L = mix(1.35, 4.5, shoulder);
      float u = g.y - w.x;
      float c = 1.0 / cosh(clamp(u / (u > 0.0 ? L : L * 1.8), -20.0, 20.0));
      float f = c * c;
      float tr = (u - 2.4 * L) / L;
      p.y += A * (f - 0.16 * exp(-tr * tr));
      float curl = (1.0 - smoothstep(-1.8, 0.8, d)) * smoothstep(-9.0, -4.5, d);
      float fall = 1.0 - smoothstep(-6.0, 0.0, d);
      float lip = smoothstep(0.55, 1.0, f);
      p.z += curl * A * 0.95 * lip;
      p.y -= curl * A * (0.12 + 0.4 * fall) * lip * lip;
      float lumps = (1.0 - smoothstep(-8.0, -3.5, d)) * smoothstep(0.1, 0.7, f);
      p.y += lumps * (vnoise(vec2(g.x * 1.6, u * 1.6 - uTime * 3.0)) - 0.3) * 0.7 * w.w * 0.5;
      rise = max(rise, f * A / 2.0 * (1.0 - broken));
    }
    p.y += sin(g.x * 0.7 + uTime * 1.1) * 0.025 + sin(g.y * 0.9 - g.x * 0.4 + uTime * 1.6) * 0.03;
    return p;
  }
  void main() {
    vec2 g = (modelMatrix * vec4(position, 1.0)).xz;
    float r;
    vec3 px = surface(g + vec2(0.06, 0.0), r);
    vec3 pz = surface(g + vec2(0.0, 0.06), r);
    vec3 p = surface(g, r);
    vRise = r;
    vNormal2 = cross(pz - p, px - p);
    vWorld = p;
    vGrid = g;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }`

const fragmentShader = /* glsl */ `
  uniform vec4 uWaves[${MAX_WAVES}];
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal2;
  varying vec2 vGrid;
  varying float vRise;
  ${noise}
  ${skyColor}
  void main() {
    vec3 toEye = cameraPosition - vWorld;
    float dist = length(toEye);
    vec3 eye = toEye / dist;
    vec3 n = normalize(vNormal2);
    float near = 1.0 / (1.0 + dist * 0.06);
    vec2 q = vGrid * 2.2;
    float e1 = vnoise(q + uTime * 0.7), e2 = vnoise(q.yx * 1.3 - uTime * 0.6 + 9.0);
    n = normalize(n + vec3(e1 - 0.5, 0.0, e2 - 0.5) * 0.35 * near);
    if (dot(n, eye) < 0.0) n = -n;

    // Light shines through the thin top of the wave.
    float rise = clamp(vRise, 0.0, 1.0);
    vec3 col = mix(vec3(0.02, 0.20, 0.27), vec3(0.04, 0.44, 0.47), smoothstep(0.05, 0.6, rise));
    col = mix(col, vec3(0.36, 0.86, 0.70), smoothstep(0.55, 1.0, rise) * 0.8);
    // Streaks fixed to the water, which rush up the face as the wave passes under them.
    float streak = fbm(vec2(vGrid.x * 1.3, vGrid.y * 0.5));
    col *= 0.82 + 0.36 * streak;

    float fres = 0.03 + 0.75 * pow(1.0 - max(dot(n, eye), 0.0), 5.0);
    vec3 refl = reflect(-eye, n);
    refl.y = abs(refl.y);
    col = mix(col, skyColor(refl), fres);
    col += vec3(1.0, 0.8, 0.5) * pow(max(dot(reflect(-eye, n), uSun), 0.0), 140.0) * 0.9;

    float foam = 0.0;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
      vec4 w = uWaves[i];
      if (w.w <= 0.0) continue;
      float dx = vGrid.x - w.y;
      float d = sqrt(dx * dx + 4.0) - 2.0 - w.z;
      float u = vGrid.y - w.x;
      float broken = 1.0 - smoothstep(-6.0, -2.5, d);
      foam = max(foam, broken * (u > 0.0 ? 1.15 * (1.0 - smoothstep(1.2, 3.2, u)) : 1.1 * exp(u / 7.0)));
      // White edge on the throwing lip and just ahead of it.
      foam = max(foam, (1.0 - smoothstep(-1.0, 4.0, d)) * (1.0 - smoothstep(0.1, 0.55, abs(u - 0.15))) * 0.85);
    }
    foam *= 0.95;
    float fn = fbm(vGrid * vec2(1.7, 1.7) + vec2(0.0, uTime * 0.25));
    float mask = smoothstep(1.0 - foam, 1.0 - foam + 0.3, fn + foam * 0.25) * step(0.02, foam);
    vec3 foamCol = mix(vec3(0.62, 0.74, 0.80), vec3(1.0, 0.95, 0.90), clamp(0.35 + n.y * 0.4 + fn * 0.5, 0.0, 1.0));
    col = mix(col, foamCol, mask);

    vec3 flatDir = normalize(vec3(-eye.x, 0.01, -eye.z));
    col = mix(col, skyColor(flatDir), smoothstep(70.0, 260.0, dist));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`

export class Water {
  readonly mesh: THREE.Mesh
  private uniforms = {
    uWaves: { value: Array.from({ length: MAX_WAVES }, () => new THREE.Vector4()) },
    uTime: { value: 0 },
    uSun: { value: SUN },
  }

  constructor(scene: THREE.Scene) {
    // Fine grid in the middle, coarse far away; it follows the action.
    const cols = 200
    const rows = 260
    const geo = new THREE.PlaneGeometry(2, 2, cols, rows).rotateX(-Math.PI / 2)
    const pos = geo.attributes.position
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      pos.setXYZ(i, 300 * (0.08 * x + 0.92 * x ** 3), 0, 300 * (0.045 * z + 0.955 * z ** 3))
    }
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, side: THREE.DoubleSide }),
    )
    this.mesh.frustumCulled = false
    scene.add(this.mesh)

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(600, 32, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uSun: { value: SUN } },
        vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `varying vec3 vDir; ${skyColor} void main() { gl_FragColor = vec4(skyColor(normalize(vDir)), 1.0);
          #include <colorspace_fragment>
        }`,
      }),
    )
    sky.renderOrder = -1
    sky.frustumCulled = false
    scene.add(sky)
  }

  update(time: number, waves: Wave[], focusX: number, focusZ: number) {
    this.uniforms.uTime.value = time
    this.uniforms.uWaves.value.forEach((v, i) => {
      const w = waves[i]
      if (w) v.set(w.z, w.peakX, w.out, waveSize(w))
      else v.set(0, 0, 0, 0)
    })
    this.mesh.position.set(focusX, 0, focusZ)
  }
}

