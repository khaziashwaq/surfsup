import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'

/** The camera's glass and film: glow, exposure, contrast and colour. */
export function makeComposer(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, samples: number) {
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.toneMappingExposure = 0.82
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: samples }))
  composer.addPass(new RenderPass(scene, camera))
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.025, 0.35, 2.8))
  composer.addPass(new OutputPass())
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDunk: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse; uniform float uTime; uniform float uDunk; varying vec2 vUv;
      void main() {
        vec2 uv = vUv + uDunk * 0.012 * vec2(sin(vUv.y * 14.0 + uTime * 6.0), cos(vUv.x * 11.0 + uTime * 5.0));
        vec3 c = texture2D(tDiffuse, uv).rgb;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 1.26);              // AgX is gentle: give back some colour
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.6); // and contrast
        c *= mix(vec3(0.97, 1.0, 1.04), vec3(1.035, 1.0, 0.955), smoothstep(0.1, 0.8, l));
        c = mix(c, vec3(0.42, 0.66, 0.68) * (0.6 + 0.6 * l), uDunk * 0.65);
        c *= 1.0 - 0.32 * dot(vUv - 0.5, vUv - 0.5) * 1.6;
        c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.014;
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
  composer.addPass(grade)
  return { composer, grade }
}
