import * as THREE from 'three'
import { clamp } from '../core/math'
import { airGLSL, outdoors } from './air'
import { noiseMapGLSL } from './noise'
import { GRID, hash, inSight, landHeight, noise } from './terrain'

/** The picture sheet, from tools/bake-trees.html. */
const FERN = 0, BROAD = 1, SHRUB = 2, PACHIRA = 3, UMBRELLA = 4, SAPLING = 7, ISLAND = 8

/** Thousands of pictures of scanned trees, each turned to face you and lit leaf by leaf by the same sun. */
export function makeForest(scene: THREE.Object3D, trees: THREE.Texture, tilt: THREE.Texture, light: THREE.Texture, count: number) {
  trees.colorSpace = THREE.SRGBColorSpace
  trees.anisotropy = tilt.anisotropy = 4
  const at: number[] = []
  const look: number[] = []
  const plant = (i: number, x: number, z: number, cell: number, size: number, sink: number) => {
    at.push(x, landHeight(x, z) - size * sink, z, size)
    look.push(cell, hash(i, 28), hash(i, 29) < 0.5 ? -1 : 1)
  }
  // The edge of the jungle: big-leaved plants and shrubs in front, trees leaning out over them.
  const edge = Math.round(count * 0.24)
  for (let i = 0, n = 0; n < edge && i < edge * 30; i++) {
    const x = (hash(i, 41) - 0.5) * 660
    const z = 131 + hash(i, 42) * 46
    const y = landHeight(x, z)
    const lush = y + 2.4 * (noise(x * 0.09, z * 0.09) - 0.5) + (z - 146) * 0.09
    if (lush < 3.4) continue
    n++
    const k = hash(i, 43)
    if (lush < 4.6) plant(i, x, z, k < 0.45 ? SHRUB : k < 0.75 ? BROAD : PACHIRA, 1.1 + 1.5 * hash(i, 44), 0.03)
    else if (k < 0.24) plant(i, x, z, FERN, 2.4 + 1.6 * hash(i, 44), 0.02)
    else if (k < 0.42) plant(i, x, z, BROAD, 2.2 + 1.8 * hash(i, 44), 0.03)
    else if (k < 0.60) plant(i, x, z, SHRUB, 2.4 + 2.2 * hash(i, 44), 0.05)
    else if (k < 0.82) plant(i, x, z, hash(i, 45) < 0.5 ? PACHIRA : SAPLING, 3.5 + 3.5 * hash(i, 44), 0.05)
    else plant(i, x, z, ISLAND + Math.floor(hash(i, 45) * 4), 7 + 5 * hash(i, 44), 0.11)
  }
  for (let i = 0; at.length < count * 4 && i < count * 50; i++) {
    const x = (hash(i, 21) - 0.5) * 2100
    const z = -135 + 1300 * hash(i, 22) ** 1.5
    const far = Math.hypot(x - clamp(x, -120, 120), z - 60)
    if (hash(i, 23) > (165 / far) ** 1.9 || !inSight(x, z)) continue
    const y = landHeight(x, z)
    if (y < 6) continue
    const e = 3
    const slope = Math.hypot(landHeight(x + e, z) - landHeight(x - e, z), landHeight(x, z + e) - landHeight(x, z - e)) / (2 * e)
    if (slope > 0.75 + 0.55 * hash(i, 24)) continue
    // On the steep and the salty edge they stay small.
    // On a crest the wind keeps them down.
    const crest = clamp((y - (landHeight(x + 9, z) + landHeight(x - 9, z) + landHeight(x, z + 9) + landHeight(x, z - 9)) / 4 - 0.8) / 4, 0, 1)
    const low = slope > 0.8 || crest > 0.6 || (z < 120 && hash(i, 30) < 0.5)
    const size = ((low ? 3.6 : 9.5) + (low ? 3 : 8.5) * hash(i, 25) ** 1.4) * (1 - 0.35 * crest)
    const k = hash(i, 27)
    plant(i, x, z, k < 0.46 ? UMBRELLA + Math.floor((k / 0.46) * 3) : k < 0.92 ? ISLAND + Math.floor(((k - 0.46) / 0.46) * 4) : SAPLING, size, low ? 0.22 : 0.2)
  }
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3))
  geo.setIndex([0, 1, 2, 0, 2, 3])
  geo.instanceCount = at.length / 4
  geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4))
  geo.setAttribute('aLook', new THREE.InstancedBufferAttribute(new Float32Array(look), 3))
  const mesh = new THREE.Mesh(
    geo,
    new THREE.ShaderMaterial({
      alphaToCoverage: true,
      side: THREE.DoubleSide,
      uniforms: { ...outdoors, uTrees: { value: trees }, uTilt: { value: tilt }, uLight: { value: light } },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec3 aLook; uniform float uClock; uniform sampler2D uLight;
        varying vec2 vUv; varying vec2 vQ; varying vec3 vR; varying vec3 vF; varying vec3 vW; varying float vTone; varying float vCell; varying float vFlip; varying vec2 vBaked;
        void main() {
          vec3 to = cameraPosition - aAt.xyz; to.y = 0.0; vF = normalize(to); vR = vec3(vF.z, 0.0, -vF.x);
          float gust = sin(uClock * 0.5 + aAt.x * 0.03 + aAt.z * 0.02) * 0.5 + 0.5;
          float bend = position.y * position.y * (0.006 + 0.014 * gust) * sin(uClock * 1.5 + aAt.x * 0.21 + aAt.z * 0.17);
          vW = aAt.xyz + (vR * (position.x + bend) + vec3(0.0, position.y, 0.0)) * aAt.w;
          vQ = position.xy; vCell = aLook.x; vTone = aLook.y; vFlip = aLook.z;
          vUv = (vec2(mod(aLook.x, 4.0), floor(aLook.x / 4.0 + 0.01)) + vec2(clamp(position.x * aLook.z + 0.5, 0.008, 0.992), clamp(position.y, 0.008, 0.992))) / vec2(4.0, 3.0);
          vBaked = texture2D(uLight, (aAt.xz - vec2(${GRID.x.toFixed(1)}, ${GRID.z.toFixed(1)})) / vec2(${(GRID.w * GRID.cell).toFixed(1)}, ${(GRID.h * GRID.cell).toFixed(1)})).rg;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${noiseMapGLSL}
        ${airGLSL}
        uniform sampler2D uTrees; uniform sampler2D uTilt;
        varying vec2 vUv; varying vec2 vQ; varying vec3 vR; varying vec3 vF; varying vec3 vW; varying float vTone; varying float vCell; varying float vFlip; varying vec2 vBaked;
        void main() {
          vec4 c = texture2D(uTrees, vUv);
          // Small copies of a leafy picture go thin; ask less of them, so far trees stay full.
          float far = smoothstep(60.0, 420.0, distance(vW, cameraPosition));
          float tree = step(3.5, vCell), island = step(7.5, vCell), umbrella = tree * step(vCell, 6.5), small = 1.0 - step(1.5, vCell);
          float a = clamp((c.a - mix(0.42, 0.20, far)) / max(fwidth(c.a), 0.08) + 0.5, 0.0, 1.0);
          if (a < 0.08) discard;
          vec3 leaf = texture2D(uTilt, vUv).xyz * 2.0 - 1.0; leaf.x *= vFlip;
          float up = vQ.y / mix(1.0, vCell < 0.5 ? 0.17 : 0.27, small); // ferns fill only the foot of their picture
          vec3 crown = vec3(vQ.x * 2.1, (up - mix(0.25, 0.55, tree)) * 2.0, 0.55); // the whole crown is rounded
          vec3 n = normalize(leaf * 0.75 + crown), N = normalize(vR * n.x + vec3(0.0, n.y, 0.0) + vF * n.z);
          float bark = smoothstep(0.0, 0.03, c.r - c.g * 1.02);
          vec3 gain = mix(vec3(0.95, 0.66, 0.62), vec3(1.40, 1.62, 1.00), island); gain = mix(gain, vec3(2.1, 2.7, 1.5), umbrella);
          gain = mix(gain, vec3(0.33, 0.36, 0.36), step(abs(vCell - 2.0), 0.5));
          vec3 base = c.rgb * mix(gain * mix(vec3(0.66, 0.90, 0.82), vec3(1.22, 1.14, 0.80), vTone), vec3(1.1), bark) + vec3(0.003, 0.007, 0.002) * (1.0 - bark);
          float lit = clamp(dot(N, uSunDir) * 0.85 + 0.12, 0.0, 1.0), through = pow(max(dot(-vF, uSunDir), 0.0), 2.0);
          // Dark inside and underneath, where leaves shade leaves.
          float open = mix(0.13, 1.0, smoothstep(mix(-0.35, 0.10, tree), 0.80, up + 0.25 * leaf.y)) * mix(0.6, 1.0, smoothstep(0.0, 0.10, dot(c.rgb, vec3(1.0)) * 1.6));
          float sun = vBaked.x * cloudShade(vW);
          vec3 col = base * (uSunCol * sun * open * (lit + through * vec3(0.5, 0.6, 0.15)) + uSkyCol * open * vBaked.y * (0.62 + 0.38 * N.y));
          gl_FragColor = vec4(haze(col, vW), a);
        }`,
    }),
  )
  mesh.frustumCulled = false
  scene.add(mesh)
}
