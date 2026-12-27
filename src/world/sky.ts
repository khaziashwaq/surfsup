import * as THREE from 'three'
import { shared } from './light'

/** Turns a real sky photograph into a cube map: the backdrop, the reflections in the water, and the ambient light. */
export function makeSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, photo: THREE.Texture, size: number) {
  photo.wrapS = THREE.RepeatWrapping
  photo.generateMipmaps = false
  photo.minFilter = THREE.LinearFilter
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { ...shared, uPhoto: { value: photo } },
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform vec3 uSunDir; uniform sampler2D uPhoto;
      void main() {
        vec3 d = normalize(vDir);
        // Mirrored, so the blue half of the sky hangs over the break.
        float turn = atan(uSunDir.x, -uSunDir.z) - atan(d.x, -d.z);
        vec3 c = texture2D(uPhoto, vec2(0.5 + turn / 6.28318, clamp(asin(max(d.y, 0.0)) / 1.5708, 0.002, 0.998))).rgb;
        c = min(c * c, 0.90); // undo the packing in tools/build-sky.py
        c = 0.6 * c / (1.0 - c);
        c += vec3(1.0, 0.86, 0.6) * smoothstep(0.99982, 0.99993, dot(d, uSunDir)) * 14.0;
        c = mix(c, vec3(0.05, 0.13, 0.15), smoothstep(0.0, -0.1, d.y));
        gl_FragColor = vec4(c, 1.0);
      }`,
  })
  const box = new THREE.Scene()
  box.add(new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), material))
  const sharp = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
  new THREE.CubeCamera(0.1, 20, sharp).update(renderer, box)
  const pmrem = new THREE.PMREMGenerator(renderer)
  scene.environment = pmrem.fromCubemap(sharp.texture).texture
  scene.background = sharp.texture
  pmrem.dispose()
  shared.uSky.value = sharp.texture
  return sharp.texture
}
