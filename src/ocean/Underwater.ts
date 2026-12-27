import * as THREE from 'three'
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js'
import { shared } from '../world/light'
import { noiseMapGLSL } from '../world/noise'
import { sandGLSL } from './seabed'
import { MAX_WAVES, wavesGLSL } from './wavesGLSL'

/** True while the lens is in the water. Shared with the sea's surface, which looks quite different from below. */
export const submerged = { value: 0 }

/**
 * The water between the lens and everything else, once the camera goes under: colour lost with distance, sunlight
 * broken into shafts and dancing nets by the surface, and the white cloud of a broken wave rolling overhead.
 * Works from the finished picture and its depth, so everything in the scene is covered alike.
 */
export class UnderwaterPass extends Pass {
  private quad: FullScreenQuad
  private material: THREE.ShaderMaterial
  private camera: THREE.PerspectiveCamera
  private foam: () => { map: THREE.Texture; centre: THREE.Vector2; size: number }

  constructor(camera: THREE.PerspectiveCamera, waves: Record<string, THREE.IUniform>, foam: () => { map: THREE.Texture; centre: THREE.Vector2; size: number }, steps: number) {
    super()
    this.camera = camera
    this.foam = foam
    this.material = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      defines: { STEPS: steps },
      uniforms: {
        ...shared, ...waves,
        tScene: { value: null }, tDepth: { value: null }, uUnproject: { value: new THREE.Matrix4() }, uEye: { value: new THREE.Vector3() },
        uTop: { value: new THREE.Vector4() }, uFoamMap: { value: null }, uFoamAt: { value: new THREE.Vector3() }, uFrame: { value: 0 }, uFloor: { value: -99 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: /* glsl */ `
        ${wavesGLSL}
        ${noiseMapGLSL}
        ${sandGLSL}
        uniform sampler2D tScene; uniform sampler2D tDepth; uniform mat4 uUnproject; uniform vec3 uEye; uniform vec4 uTop; // slope x, slope z, height at the lens
        uniform sampler2D uFoamMap; uniform vec3 uFoamAt; uniform float uFrame; uniform float uFloor; // the cloud stays above this: he has got under it
        uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol;
        varying vec2 vUv;
        // Red goes within a couple of metres, blue and green carry on.
        const vec3 LOSS = vec3(0.30, 0.066, 0.052);

        float noise3(vec3 p) {
          float k = floor(p.z), f = p.z - k; f = f * f * (3.0 - 2.0 * f);
          return mix(vnoise(p.xy + k * vec2(37.0, 17.0)), vnoise(p.xy + (k + 1.0) * vec2(37.0, 17.0)), f);
        }
        float top(vec2 q) { float d = length(q - uEye.xz); return (uTop.z + dot(q - uEye.xz, uTop.xy) * exp(-d * 0.3)) * exp(-d * 0.10); }
        /** Sunlight focused by the ripples it came through: bright threads round dim cells. */
        float net(vec3 p, float up) {
          vec3 s = normalize(vec3(uSunDir.x, 0.95, uSunDir.z)); // the beam is bent steeper as it enters
          vec2 q = p.xz + s.xz / s.y * up;
          q += (vec2(vnoise(q * 0.7 + uTime * 0.3), vnoise(q * 0.7 + 20.0 - uTime * 0.25)) - 0.5) * 1.1;
          float a = abs(vnoise(q * 1.15 + uTime * 0.36) - vnoise(q * 1.32 + 40.0 - uTime * 0.33)), b = abs(vnoise(q * 2.5 - uTime * 0.6 + 9.0) - vnoise(q * 2.8 + uTime * 0.52));
          return pow(1.0 - a, 7.0) * 1.25 + pow(1.0 - b, 9.0) * 0.55;
        }
        /** The same light seen from the side, as slanting shafts: only the broad ones show. */
        float beam(vec3 p, float up) {
          vec3 s = normalize(vec3(uSunDir.x, 0.95, uSunDir.z)); vec2 q = p.xz + s.xz / s.y * up;
          float a = abs(vnoise(q * 0.62 + uTime * 0.16) - vnoise(q * 0.75 + 40.0 - uTime * 0.14)), b = vnoise(q * 0.21 + 70.0 + uTime * 0.05);
          return pow(1.0 - a, 9.0) * smoothstep(0.35, 0.65, b);
        }
        /** Air beaten into the water: the rolling cloud under a broken wave, and what it leaves hanging near the surface. */
        float cloud(vec3 p, float up) {
          if (up < -3.5) return 0.0;
          float d = 0.0, fall = p.y - uFloor; if (fall < 0.0) return 0.0;
          for (int i = 0; i < ${MAX_WAVES}; i++) {
            vec4 w = uWaves[i]; float u = p.z - w.x;
            if (w.w < 0.4 || u > 5.0 || u < -14.0) continue;
            float broke = 1.0 - smoothstep(-7.0, -1.5, openFace(w, p.x));
            if (broke <= 0.0) continue;
            float H = w.w, front = smoothstep(2.4, 0.9, u), age = clamp(-u / 12.0, 0.0, 1.0);
            // Deep and dense at the front; behind it the bubbles thin out and rise.
            float deep = H * mix(0.44, 0.05, sqrt(age));
            vec3 q = vec3(p.x * 0.85, (p.y * 1.0 + uTime * 0.7) * 0.9, (u + uTime * 1.9) * 0.85); // it turns over as it comes
            float n = noise3(q * 1.2) * 0.50 + noise3(q * 2.9 + 7.0) * 0.30 + noise3(q * 7.1) * 0.20;
            float body = smoothstep(deep * 1.25, deep * 0.45, up + (0.5 - n) * H * 0.75 * (1.0 - 0.7 * age));
            d = max(d, broke * front * body * smoothstep(0.43, 0.55, n + 0.20 * (1.0 - age) * (1.0 - age)) * mix(1.6, 0.25, sqrt(age)) * smoothstep(-14.0, -9.0, u) * smoothstep(0.0, 0.5, fall - n * 0.5));
          }
          vec2 fm = (p.xz - uFoamAt.xy) / uFoamAt.z + 0.5;
          if (up < 0.8 && up > -0.3 && max(abs(fm.x - 0.5), abs(fm.y - 0.5)) < 0.49) {
            float laid = texture2D(uFoamMap, fm).r;
            if (laid > 0.05) d = max(d, laid * exp(-max(up, 0.0) * 5.5) * smoothstep(0.42, 0.70, noise3(vec3(p.x, p.y * 1.6 - uTime * 0.3, p.z) * 2.1)) * 0.5);
          }
          return d;
        }
        void main() {
          vec4 near4 = uUnproject * vec4(vUv * 2.0 - 1.0, -1.0, 1.0); vec3 lens = near4.xyz / near4.w;
          float edge = lens.y - top(lens.xz); // above the waterline on the glass is a dry picture
          vec3 dry = texture2D(tScene, vUv).rgb;
          if (edge > 0.004) { gl_FragColor = vec4(dry, 1.0); return; }

          // Water in front of a flat lens bends the picture a little.
          vec2 uv = vUv + 0.0016 * vec2(sin(vUv.y * 19.0 + uTime * 1.7), cos(vUv.x * 16.0 + uTime * 1.4));
          vec3 scene = texture2D(tScene, uv).rgb;
          float z = texture2D(tDepth, uv).r;
          vec4 far4 = uUnproject * vec4(uv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); vec3 at = far4.xyz / far4.w;
          vec3 ray = at - uEye; float dist = length(ray); ray /= dist;
          vec3 aim = normalize((uUnproject * vec4(uv * 2.0 - 1.0, 0.5, 1.0)).xyz / (uUnproject * vec4(uv * 2.0 - 1.0, 0.5, 1.0)).w - uEye);
          if (z >= 1.0) { ray = aim; dist = 200.0; }

          // Light has already been through the water above whatever it falls on.
          float over = top(at.xz) - at.y, wet = smoothstep(0.05, 0.5, over) * step(z, 0.99999);
          if (wet > 0.0) scene *= mix(vec3(1.0), exp(-LOSS * over * 1.5) * mix(1.0, 0.45 + 1.15 * net(at, over), exp(-over * 0.16)), wet);

          // The water itself glows: brightest towards the sun and the surface, fading to blue in the deep.
          float eyeDown = max(uTop.z - uEye.y, 0.0), sunward = max(dot(ray, normalize(vec3(uSunDir.x, 0.75, uSunDir.z))), 0.0);
          vec3 ambient = (vec3(0.006, 0.075, 0.115) + vec3(0.018, 0.125, 0.135) * pow(clamp(ray.y * 0.5 + 0.55, 0.0, 1.0), 2.0) + vec3(0.07, 0.22, 0.19) * pow(sunward, 6.0)) * 1.15;
          ambient *= mix(1.0, 0.65, smoothstep(0.0, -0.8, ray.y)) * exp(-LOSS * eyeDown * 0.6);

          float reach = min(dist, 17.0), stride = reach / float(STEPS);
          float t = stride * fract(52.9829189 * fract(dot(gl_FragCoord.xy + mod(uFrame, 64.0) * 5.588238, vec2(0.06711056, 0.00583715))));
          vec3 glow = vec3(0.0); float clear = 1.0;
          for (int i = 0; i < STEPS; i++, t += stride) {
            vec3 p = uEye + ray * t; float up = top(p.xz) - p.y;
            float air = cloud(p, up);
            vec3 seen = exp(-LOSS * t);
            // Shafts, all slanting the same way the sun does.
            float shaft = up > 0.0 ? beam(p, up) * exp(-up * 0.22) : 0.0;
            glow += clear * seen * uSunCol * vec3(0.012, 0.036, 0.034) * shaft * stride * (0.12 + 1.7 * pow(sunward, 3.0));
            if (air > 0.01) {
              // Thousands of tiny mirrors: white where light gets in, blue-green and dim deep inside.
              float inside = cloud(p + vec3(uSunDir.x * 0.7, 0.55, uSunDir.z * 0.7), up - 0.55);
              vec3 lit = uSunCol * 0.62 * exp(-inside * vec3(2.4, 1.7, 1.6)) + uSkyCol * vec3(0.32, 0.50, 0.55) * (0.55 + 0.95 * exp(-inside * 1.4));
              lit *= exp(-LOSS * max(up, 0.0) * 0.8) * vec3(0.78, 0.97, 1.0);
              float take = 1.0 - exp(-air * stride * 4.5);
              glow += clear * seen * lit * take; clear *= 1.0 - take;
            }
          }
          vec3 T = exp(-LOSS * min(dist, 90.0));
          vec3 col = (scene * T + ambient * (1.0 - T)) * clear + glow;

          // The waterline on the glass: a dark lens-shaped rim with a bright lip.
          float rim = smoothstep(-0.012, 0.0, edge);
          col = mix(col, mix(col * 0.35, dry * 1.2, smoothstep(0.55, 1.0, rim)), rim);
          gl_FragColor = vec4(col, 1.0);
        }`,
    })
    this.quad = new FullScreenQuad(this.material)
    this.enabled = false
  }

  /** `height` gives the water's surface anywhere. Turns the pass on only while the lens is at or under it. */
  watch(height: (x: number, z: number) => number, floor: number) {
    const { x, y, z } = this.camera.position
    const h = height(x, z)
    this.enabled = y < h + 0.12
    submerged.value = y < h ? 1 : 0
    if (!this.enabled) return
    this.material.uniforms.uFloor.value = floor
    const e = 0.3
    ;(this.material.uniforms.uTop.value as THREE.Vector4).set((height(x + e, z) - height(x - e, z)) / (2 * e), (height(x, z + e) - height(x, z - e)) / (2 * e), h, 0)
  }

  render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const u = this.material.uniforms
    const { camera } = this
    u.tScene.value = read.texture
    u.tDepth.value = read.depthTexture
    ;(u.uUnproject.value as THREE.Matrix4).copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse)
    ;(u.uEye.value as THREE.Vector3).setFromMatrixPosition(camera.matrixWorld)
    const f = this.foam()
    u.uFoamMap.value = f.map
    ;(u.uFoamAt.value as THREE.Vector3).set(f.centre.x, f.centre.y, f.size)
    u.uFrame.value++
    renderer.setRenderTarget(this.renderToScreen ? null : write)
    this.quad.render(renderer)
  }
}
