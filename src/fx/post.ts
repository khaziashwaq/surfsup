import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { LOOK, rgb } from '../world/looks'
import { DepthTap, MotionBlur } from './MotionBlur'
import type { UnderwaterPass } from '../ocean/Underwater'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

/** The camera's glass and film: glow, exposure, contrast and colour. */
export function makeComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, samples: number, underwater: UnderwaterPass, blur: boolean) {
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.toneMappingExposure = LOOK.exposure
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(4, 4) }))
  composer.addPass(new RenderPass(scene, camera))
  const depth = new DepthTap()
  composer.addPass(depth)
  composer.addPass(underwater)
  const motion = blur ? new MotionBlur(camera, depth) : undefined
  if (motion) composer.addPass(motion)
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), LOOK.bloom, 0.45, 2.8))
  composer.addPass(new OutputPass())
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDrip: { value: 0 }, uDepth: { value: null as THREE.Texture | null }, uFocus: { value: 6 }, uLens: { value: new THREE.Vector3() } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uDepth; uniform float uFocus; uniform vec3 uLens; // near, far, aspect
      float away(vec2 uv) { float z = texture2D(uDepth, uv).r; return uLens.x * uLens.y / (uLens.y - z * (uLens.y - uLens.x)); }
      float blurAt(float d) { return clamp((1.0 - uFocus / max(d, 0.1)) * ${LOOK.lens.toFixed(2)} - 0.04, 0.0, 1.0) * 0.0042; } // of the picture's height
      uniform sampler2D tDiffuse; uniform float uTime; uniform float uDrip; varying vec2 vUv;
      void main() {
        vec2 uv = vUv;
        if (uDrip > 0.0) {
          // Just up from below: water sheets off the glass and breaks into drops that run down it.
          uv += uDrip * uDrip * 0.006 * vec2(sin(vUv.y * 9.0 + uTime * 5.0) + sin(vUv.x * 13.0), cos(vUv.x * 8.0 + uTime * 3.0));
          for (int i = 0; i < 2; i++) {
            float k = float(i); vec2 g = vUv * vec2(15.0 + 12.0 * k, 5.0 + 5.0 * k); float col = floor(g.x), r = fract(sin(col * 91.7 + k * 13.0) * 4375.5);
            g.y += uTime * (0.25 + 1.1 * r * r) + r * 9.0; vec2 c = fract(g) - vec2(0.3 + 0.4 * r, 0.35); float id = fract(sin(dot(vec2(col, floor(g.y)), vec2(12.9, 78.2)) + k) * 43758.5);
            c.y *= c.y > 0.0 ? 0.55 : 1.3;
            float in1 = smoothstep(0.30, 0.10, length(c)) * step(1.0 - 0.75 * uDrip, id);
            uv -= c * in1 * vec2(0.035, 0.055) * (1.0 - 0.4 * k);
          }
        }
        vec3 c = texture2D(tDiffuse, uv).rgb;
        #if ${LOOK.lens > 0 ? 1 : 0}
          // A long lens holds one distance sharp. What is behind him softens; he never bleeds into it.
          float here = away(uv), wide = blurAt(here);
          if (wide > 0.0004) {
            vec3 sum = c * c; float w = 1.0;
            for (int i = 1; i < 28; i++) {
              float r = sqrt(float(i) / 28.0), a = float(i) * 2.39996; vec2 at = uv + vec2(cos(a) / uLens.z, sin(a)) * r * wide;
              float k = step(here * 0.7, away(at)); vec3 s = texture2D(tDiffuse, at).rgb; sum += s * s * k; w += k;
            }
            c = sqrt(sum / w);
          }
        #endif
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, ${LOOK.colour.toFixed(2)});            // AgX is gentle: give back some colour
        c = mix(c, c * c * (3.0 - 2.0 * c), ${LOOK.contrast.toFixed(2)}); // and contrast
        c *= mix(${rgb(LOOK.shadows)}, ${rgb(LOOK.lights)}, smoothstep(0.1, 0.8, l));
        c *= 1.0 - 0.32 * dot(vUv - 0.5, vUv - 0.5) * 1.6;
        c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * ${LOOK.grain.toFixed(3)};
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
  // The scene and its depth change places every frame, so ask for the depth at the last moment.
  const develop = grade.render.bind(grade)
  grade.render = (...args) => {
    grade.uniforms.uDepth.value = depth.texture
    develop(...args)
  }
  composer.addPass(grade)
  return { composer, grade, motion }
}
