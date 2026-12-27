import * as THREE from 'three'
import { FullQuad } from '../fx/FullQuad'
import { SHADE } from './land'
import { SUN } from './light'
import { landHeight } from './terrain'

/**
 * The sun never moves here, so the long shadows of palms and driftwood are drawn on the sand once.
 * Every corner slides down the sunbeam until it meets the beach.
 */
export function makeShade(renderer: THREE.WebGLRenderer, casters: THREE.Mesh[]) {
  const make = () => new THREE.WebGLRenderTarget(2048, 512, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
  const [a, b] = [make(), make()]
  // The beach and dunes from the side, as a table the shader can look the ground up in.
  const N = 128
  const profile = new Uint16Array(N * N)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) profile[j * N + i] = THREE.DataUtils.toHalfFloat(landHeight(SHADE.x + ((i + 0.5) / N) * SHADE.w, SHADE.z + ((j + 0.5) / N) * SHADE.h))
  const floor = new THREE.DataTexture(profile, N, N, THREE.RedFormat, THREE.HalfFloatType)
  floor.minFilter = floor.magFilter = THREE.LinearFilter
  floor.needsUpdate = true
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthTest: false, blending: THREE.CustomBlending, blendEquation: THREE.MinEquation,
    uniforms: { uFloor: { value: floor }, uSun: { value: SUN } },
    vertexShader: /* glsl */ `
      uniform sampler2D uFloor; uniform vec3 uSun;
      const vec4 AREA = vec4(${SHADE.x.toFixed(1)}, ${SHADE.z.toFixed(1)}, ${SHADE.w.toFixed(1)}, ${SHADE.h.toFixed(1)});
      void main() {
        #ifdef USE_INSTANCING
          vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
        #else
          vec4 w = modelMatrix * vec4(position, 1.0);
        #endif
        // Down the beam in small steps, because the dunes behind the beach climb faster than the light falls.
        vec2 at = w.xz; float y = w.y;
        for (int i = 0; i < 160; i++) {
          float over = y - texture2D(uFloor, (at - AREA.xy) / AREA.zw).r;
          if (over <= 0.0) break;
          float drop = max(over * 0.45, 0.01);
          y -= drop; at -= uSun.xz / uSun.y * drop;
        }
        gl_Position = vec4((at - AREA.xy) / AREA.zw * 2.0 - 1.0, 0.0, 1.0);
      }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(vec3(0.12), 1.0); }',
  })
  const scene = new THREE.Scene()
  scene.background = new THREE.Color(1, 1, 1)
  const homes = casters.map((m) => [m, m.parent, m.material, m.frustumCulled] as const)
  homes.forEach(([m]) => { m.updateMatrixWorld(true); m.frustumCulled = false; m.material = material; scene.add(m) })
  const old = renderer.getRenderTarget()
  renderer.setRenderTarget(a)
  renderer.render(scene, new THREE.Camera())
  homes.forEach(([m, home, look, cull]) => { m.material = look; m.frustumCulled = cull; home?.add(m) })
  // The sun is a disc, so an edge goes soft with distance.
  const blur = new FullQuad({ uMap: { value: a.texture } }, /* glsl */ `
    uniform sampler2D uMap; varying vec2 vUv;
    void main() {
      float s = 0.0, w = 0.0;
      for (int i = -4; i <= 4; i++) for (int j = -2; j <= 2; j++) { float k = exp(-float(i * i) * 0.12 - float(j * j) * 0.3); s += k * texture2D(uMap, vUv + vec2(float(i), float(j)) / vec2(2048.0, 512.0) * 1.2).r; w += k; }
      vec2 edge = smoothstep(0.0, 0.03, vUv) * smoothstep(1.0, 0.97, vUv);
      gl_FragColor = vec4(vec3(mix(1.0, s / w, edge.x * edge.y)), 1.0);
    }`)
  blur.render(renderer, b)
  renderer.setRenderTarget(old)
  a.dispose()
  return b.texture
}
