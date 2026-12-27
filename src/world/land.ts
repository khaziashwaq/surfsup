import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { sandHeight } from '../ocean/seabed'
import { shared } from './light'
import { noiseMapGLSL, uNoise } from './noise'

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
function noise(x: number, y: number) {
  const i = Math.floor(x)
  const j = Math.floor(y)
  let f = x - i
  let g = y - j
  f = f * f * (3 - 2 * f)
  g = g * g * (3 - 2 * g)
  return (hash(i, j) * (1 - f) + hash(i + 1, j) * f) * (1 - g) + (hash(i, j + 1) * (1 - f) + hash(i + 1, j + 1) * f) * g
}
const fbm = (x: number, y: number) => noise(x, y) * 0.5 + noise(x * 2.1 + 5, y * 2.1) * 0.26 + noise(x * 4.3, y * 4.3 + 9) * 0.14 + noise(x * 8.7, y * 8.7) * 0.07
const step = THREE.MathUtils.smoothstep

export function landHeight(x: number, z: number) {
  const dune = step(z, 126, 150) * (1.1 + 1.5 * noise(x * 0.06, z * 0.07))
  const hills = step(z, 165, 420) * (18 + 95 * fbm(x * 0.006 + 3, z * 0.006))
  // Headlands either side make it a bay.
  const cape = (cx: number, reach: number, h: number, w: number) => {
    const along = step(z, reach, reach + 130)
    const side = Math.max(0, 1 - ((x - cx) / w) ** 2)
    return h * along * side * (0.55 + 0.9 * fbm(x * 0.013, z * 0.013))
  }
  const capes = cape(-390, -95, 78, 170) + cape(430, -10, 62, 190)
  const canopy = step(hills + capes, 5, 16) * (noise(x * 0.16, z * 0.16) * 2 + noise(x * 0.4, z * 0.4))
  return sandHeight(x, z) + dune + hills + capes + canopy
}

export type Nature = { sand: THREE.Texture; trees: THREE.Texture; tilt: THREE.Texture; rocks: Pick<GLTF, 'scene'> }

export function makeLand(scene: THREE.Object3D, nature: Nature, treeCount: number) {
  nature.sand.wrapS = nature.sand.wrapT = THREE.RepeatWrapping
  nature.sand.anisotropy = 8
  const geo = new THREE.PlaneGeometry(2, 1, 300, 260).rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i)
    const v = pos.getZ(i) + 0.5
    const x = 60 * u + 690 * u ** 3
    const z = v < 0.22 ? -130 + (v / 0.22) * 225 : 95 + ((v - 0.22) / 0.78) ** 2.1 * 620
    pos.setXYZ(i, x, landHeight(x, z), z)
  }
  geo.computeVertexNormals()
  const mat = new THREE.MeshStandardMaterial({ roughness: 1 })
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNoise = uNoise
    s.uniforms.uSand = { value: nature.sand }
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${noiseMapGLSL}\nuniform sampler2D uSand; float wetness = 0.0; float veg = 0.0; vec2 tilt = vec2(0.0);`)
      .replace('#include <color_fragment>', /* glsl */ `
        float d0 = length(vW - cameraPosition), near = 1.0 - smoothstep(6.0, 40.0, d0);
        // A scan of real trampled sand at two scales, so the repeat never shows.
        const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
        vec3 s1 = texture2D(uSand, vW.xz / 2.3).rgb, s2 = texture2D(uSand, turn * vW.xz / 6.7).rgb;
        float patchy = smoothstep(0.35, 0.65, fbm(vW.xz * 0.22 + 5.0));
        tilt = (s1.xy - 0.5) * mix(0.7, 1.7, patchy) + ((s2.xy - 0.5) * turn) * 1.5;
        float grain = mix(0.5, s1.b * 0.6 + s2.b * 0.4, 0.4 + 0.6 * near), mid = fbm(vW.xz * 0.9), big = fbm(vW.xz * 0.09);
        wetness = 1.0 - smoothstep(0.12, 0.55, vW.y + (mid - 0.5) * 0.16);
        vec3 dry = mix(vec3(0.60, 0.455, 0.295), vec3(0.72, 0.585, 0.41), big) * (0.62 + 0.18 * mid + 0.58 * grain);
        vec3 sand = mix(dry, dry * vec3(0.40, 0.38, 0.37), wetness);
        // Seaweed and shell line left by the last high tide.
        float line = 1.0 - smoothstep(0.0, 0.05, abs(vW.y - 0.86 - (big - 0.5) * 0.35));
        sand = mix(sand, vec3(0.10, 0.075, 0.045), line * smoothstep(0.50, 0.72, fbm(vW.xz * 2.6)) * 0.8);
        veg = smoothstep(3.3, 4.6, vW.y + (mid - 0.5) * 2.4);
        float leafy = fbm(vW.xz * 0.45 + vW.y * 0.2), tone = fbm(vW.xz * 0.035 + 8.0);
        vec3 green = mix(vec3(0.010, 0.020, 0.008), vec3(0.034, 0.052, 0.016), leafy * 0.75 + tone * 0.45);
        float cliff = smoothstep(0.62, 0.42, normalize(cross(dFdx(vW), dFdy(vW))).y * (gl_FrontFacing ? 1.0 : -1.0)) * smoothstep(14.0, 4.0, vW.y);
        green = mix(green, vec3(0.085, 0.072, 0.058) * (0.6 + leafy), cliff);
        diffuseColor.rgb = mix(sand, green, veg);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(1.0, 0.16, wetness * wetness * (1.0 - veg));')
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        {
          // Footprints, wind ripples and grain close by; tree crowns far off.
          vec2 q = vW.xz, g1 = -tilt * (1.0 - 0.93 * wetness) * (1.0 - smoothstep(20.0, 90.0, d0));
          float e2 = 0.5; vec2 g3 = vec2(fbm((q + vec2(e2, 0.0)) * 0.45) - leafy, fbm((q + vec2(0.0, e2)) * 0.45) - leafy) / e2 * 3.2;
          vec2 g = mix(g1, g3, veg);
          normal = normalize(normal - (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz);
        }`)
      .replace('#include <opaque_fragment>', `outgoingLight = mix(outgoingLight, vec3(0.50, 0.60, 0.70), 1.0 - exp(-d0 * d0 / 5.0e5));\n#include <opaque_fragment>`)
  }
  const land = new THREE.Mesh(geo, mat)
  land.receiveShadow = true
  land.frustumCulled = false
  scene.add(land)
  palms(scene)
  grass(scene)
  forest(scene, nature, treeCount)
  boulders(scene, nature.rocks)
}

/** Thousands of pictures of real trees, each turned to face you and lit by the same sun. */
function forest(scene: THREE.Object3D, { trees, tilt }: Nature, count: number) {
  trees.colorSpace = THREE.SRGBColorSpace
  trees.anisotropy = 4
  const at: number[] = []
  const look: number[] = []
  for (let i = 0; at.length < count * 4 && i < count * 60; i++) {
    const x = (hash(i, 21) - 0.5) * 1380
    const z = -110 + hash(i, 22) * 620
    const far = Math.hypot(x, z - 60)
    if (hash(i, 23) > (210 / far) ** 1.2) continue
    const y = landHeight(x, z)
    const bush = y < 6.5
    if (y < 3.4 || (bush && z > 100 && hash(i, 24) > 0.35)) continue
    const size = bush ? 2 + hash(i, 25) * 2.5 : 9 + 9 * hash(i, 25) ** 1.5
    at.push(x, y - (bush ? 0.15 : size * 0.2), z, size)
    look.push(bush || hash(i, 26) < 0.12 ? Math.floor(hash(i, 27) * 4) : 4 + Math.floor(hash(i, 27) * 3), hash(i, 28), hash(i, 29) < 0.5 ? -1 : 1)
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
      uniforms: { ...shared, uTrees: { value: trees }, uTilt: { value: tilt }, uWind: wind },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; attribute vec3 aLook; uniform float uWind;
        varying vec2 vUv; varying vec2 vQ; varying vec3 vR; varying vec3 vF; varying float vTone; varying float vDist; varying float vFlip;
        void main() {
          vec3 to = cameraPosition - aAt.xyz; to.y = 0.0; vF = normalize(to); vR = vec3(vF.z, 0.0, -vF.x);
          float bend = position.y * position.y * 0.012 * sin(uWind * 1.3 + aAt.x * 0.21 + aAt.z * 0.17);
          vec3 p = aAt.xyz + (vR * (position.x + bend) + vec3(0.0, position.y, 0.0)) * aAt.w;
          vQ = position.xy; vFlip = aLook.z; vTone = aLook.y;
          vUv = (vec2(mod(aLook.x, 4.0), floor(aLook.x / 4.0)) + vec2(clamp(position.x * aLook.z + 0.5, 0.01, 0.99), clamp(position.y, 0.01, 0.99))) / vec2(4.0, 2.0);
          vec4 mv = viewMatrix * vec4(p, 1.0); vDist = -mv.z; gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTrees; uniform sampler2D uTilt; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol;
        varying vec2 vUv; varying vec2 vQ; varying vec3 vR; varying vec3 vF; varying float vTone; varying float vDist; varying float vFlip;
        void main() {
          vec4 c = texture2D(uTrees, vUv);
          float a = clamp((c.a - 0.38) / max(fwidth(c.a), 0.1) + 0.5, 0.0, 1.0);
          if (a < 0.1) discard;
          vec3 leaf = texture2D(uTilt, vUv).xyz * 2.0 - 1.0; leaf.x *= vFlip;
          vec3 crown = vec3(vQ.x * 2.2, (vQ.y - 0.45) * 1.9, 0.55); // the whole crown is rounded
          vec3 n = normalize(leaf * 0.6 + crown), N = normalize(vR * n.x + vec3(0.0, n.y, 0.0) + vF * n.z);
          // Even out the two species, then vary each tree a little between blue-green and olive.
          float kind = step(4.0, floor(vUv.x * 4.0) + 4.0 * floor(vUv.y * 2.0)) * step(vUv.x, 0.75);
          vec3 base = c.rgb * mix(vec3(0.40, 0.62, 0.34), vec3(2.0, 2.7, 1.2), kind) * mix(vec3(0.75, 0.95, 0.95), vec3(1.35, 1.2, 0.8), vTone) + vec3(0.004, 0.010, 0.003);
          float lit = clamp(dot(N, uSunDir) * 0.8 + 0.2, 0.0, 1.0), through = pow(max(dot(-vF, uSunDir), 0.0), 3.0);
          float open = mix(0.30, 1.0, smoothstep(0.15, 0.85, vQ.y));
          vec3 col = base * (uSunCol * (lit * open + through * vec3(0.5, 0.6, 0.15) * open) + uSkyCol * open * (0.75 + 0.35 * N.y));
          col = mix(col, vec3(0.50, 0.60, 0.70), 1.0 - exp(-vDist * vDist / 5.0e5));
          gl_FragColor = vec4(col, a);
        }`,
    }),
  )
  mesh.frustumCulled = false
  scene.add(mesh)
}

/** Scanned rocks where the headlands meet the sea, and a few on the beach. */
function boulders(scene: THREE.Object3D, rocks: Pick<GLTF, 'scene'>) {
  const shapes: THREE.Mesh[] = []
  rocks.scene.updateMatrixWorld(true)
  rocks.scene.traverse((o) => o instanceof THREE.Mesh && shapes.push(o))
  const spots: [number, number, number][] = [
    [-10.2, 103.6, 0.75], [-12.4, 104.6, 1.15], [-11.4, 102.2, 0.5], [-8.6, 103.0, 0.35], [-15.0, 103.2, 0.9],
    [5.6, 101.8, 0.6], [6.9, 102.6, 1.0], [4.5, 101.0, 0.35], [8.4, 101.9, 0.75], [17.6, 105.4, 1.2],
  ]
  for (let i = 0; spots.length < 230 && i < 60000; i++) {
    const x = (hash(i, 31) - 0.5) * 1200
    const z = -130 + hash(i, 32) * 240
    if (Math.abs(x) < 190) continue
    const y = landHeight(x, z)
    if (y > -1.6 && y < 2.2) spots.push([x, z, 1.2 + 3.6 * hash(i, 33) ** 2])
  }
  const m = new THREE.Matrix4()
  shapes.forEach((shape, k) => {
    const geo = shape.geometry.clone().applyMatrix4(shape.matrixWorld)
    geo.computeBoundingBox()
    const c = geo.boundingBox!.getCenter(new THREE.Vector3())
    geo.translate(-c.x, -c.y, -c.z)
    const mat = (shape.material as THREE.MeshStandardMaterial).clone()
    mat.color.set('#7f8b97')
    mat.onBeforeCompile = (s) => {
      // Dark and glossy up to the splash line.
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vHigh;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvHigh = (instanceMatrix * vec4(position, 1.0)).y;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vHigh;')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nfloat damp = 1.0 - smoothstep(0.35, 1.1, vHigh); diffuseColor.rgb *= 1.0 - 0.6 * damp; roughnessFactor = mix(roughnessFactor, 0.25, damp);')
    }
    const mine = spots.filter((_, i) => i % shapes.length === k)
    const inst = new THREE.InstancedMesh(geo, mat, mine.length)
    mine.forEach(([x, z, s], i) => {
      m.makeRotationY(hash(i, k + 40) * 6.28).scale(new THREE.Vector3(s, s * (0.8 + hash(i, k + 50) * 0.5), s)).setPosition(x, Math.max(landHeight(x, z), -0.9) + s * 0.12, z)
      inst.setMatrixAt(i, m)
    })
    inst.receiveShadow = true // too far off for the shadow map, which only covers the surfer
    inst.frustumCulled = false
    scene.add(inst)
  })
}

const wind = { value: 0 }
export const setWind = (t: number) => (wind.value = t)

function sway(mat: THREE.Material, amount: string) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uWind = wind
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      { float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z; float k = ${amount};
        transformed.x += k * (sin(uWind * 1.1 + ph) * 0.6 + sin(uWind * 2.7 + ph * 1.7 + position.x) * 0.35);
        transformed.z += k * (cos(uWind * 0.9 + ph) * 0.5 - 0.5); }`,
    )
  }
}

function palms(scene: THREE.Object3D) {
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#7b6a55', roughness: 1 })
  const leafMat = new THREE.MeshStandardMaterial({ map: frondTexture(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6 })
  sway(trunkMat, 'position.y * position.y * 0.0022')
  sway(leafMat, 'position.y * position.y * 0.0022 + 0.02 * length(position.xz)')
  const H = 9.5
  const lean = (t: number) => new THREE.Vector3(2.1 * t * t, H * t, 0.5 * Math.sin(t * 2))
  const curve = new THREE.CatmullRomCurve3([0, 0.2, 0.4, 0.6, 0.8, 1].map(lean))
  const trunk = new THREE.TubeGeometry(curve, 60, 1, 9)
  const tp = trunk.attributes.position
  for (let i = 0; i < tp.count; i++) {
    const ring = Math.floor(i / 10)
    const t = ring / 60
    const c = curve.getPointAt(t)
    const r = 0.13 + 0.15 * (1 - t) ** 2.5 + (ring % 2) * 0.012
    tp.setXYZ(i, c.x + (tp.getX(i) - c.x) * r, c.y + (tp.getY(i) - c.y) * r, c.z + (tp.getZ(i) - c.z) * r)
  }
  trunk.computeVertexNormals()
  const top = curve.getPointAt(1)
  const p: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let f = 0; f < 21; f++) {
    const a = f * 2.399
    const rise = 0.95 - (f / 21) * 1.5
    const len = 3.6 + hash(f, 3) * 1.1
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    const across = new THREE.Vector3(-out.z, 0, out.x)
    let y = 0
    let r = 0
    const base = p.length / 3
    for (let i = 0; i <= 10; i++) {
      const t = i / 10
      const pitch = rise - t * 1.75
      if (i) {
        y += Math.sin(pitch) * (len / 10)
        r += Math.cos(pitch) * (len / 10)
      }
      const c = top.clone().addScaledVector(out, r)
      c.y += y
      const w = 0.62 * Math.sin(Math.min(1, t * 3 + 0.15) * 1.57) * (1 - t * 0.35)
      for (const s of [-1, 0, 1]) {
        const q = c.clone().addScaledVector(across, s * w)
        q.y -= Math.abs(s) * w * 0.55
        p.push(q.x, q.y, q.z)
        uv.push(s * 0.5 + 0.5, t)
      }
      if (i < 10) for (const s of [0, 1]) {
        const k = base + i * 3 + s
        idx.push(k, k + 1, k + 3, k + 1, k + 4, k + 3)
      }
    }
  }
  const leaves = new THREE.BufferGeometry()
  leaves.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  leaves.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  leaves.setIndex(idx)
  leaves.computeVertexNormals()
  const spots: [number, number, number][] = [[-9, 131, 1], [-13.5, 134, 0.86], [11, 133, 1.08], [24, 137, 0.95]]
  for (let i = 0; i < 44; i++) spots.push([(hash(i, 1) - 0.5) * 340, 134 + hash(i, 2) * 26, 0.75 + hash(i, 4) * 0.5])
  const m = new THREE.Matrix4()
  for (const [g, mt] of [[trunk, trunkMat], [leaves, leafMat]] as const) {
    const inst = new THREE.InstancedMesh(g, mt, spots.length)
    spots.forEach(([x, z, s], i) => {
      m.makeRotationY(hash(i, 7) * 6.28).scale(new THREE.Vector3(s, s, s)).setPosition(x, landHeight(x, z) - 0.2, z)
      inst.setMatrixAt(i, m)
    })
    inst.frustumCulled = false
    scene.add(inst)
  }
}

function frondTexture() {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 1024
  const g = c.getContext('2d')!
  for (let i = 0; i < 96; i++) {
    const y = 1024 - (i / 96) * 1010
    for (const s of [-1, 1]) {
      const l = 118 * (0.75 + 0.25 * Math.random())
      const k = Math.random()
      g.fillStyle = `rgb(${62 + k * 60} ${88 + k * 46} ${34 + k * 16})`
      g.beginPath()
      g.moveTo(128, y)
      g.quadraticCurveTo(128 + s * l * 0.6, y - 16, 128 + s * l, y - 50 - Math.random() * 18)
      g.quadraticCurveTo(128 + s * l * 0.5, y - 4, 128, y + 8)
      g.fill()
    }
  }
  g.fillStyle = '#8d8a4a'
  g.fillRect(124, 0, 8, 1024)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

function grass(scene: THREE.Object3D) {
  const p: number[] = []
  const col: number[] = []
  for (let i = 0; i < 26; i++) {
    const a = i * 2.4
    const r = 0.05 + hash(i, 1) * 0.12
    const h = 0.35 + hash(i, 2) * 0.5
    const bend = 0.15 + hash(i, 5) * 0.35
    const x = Math.cos(a) * r
    const z = Math.sin(a) * r
    const w = 0.009
    const at = (t: number): [number, number, number] => [x + Math.cos(a) * bend * t * t, h * t * (1 - 0.15 * t), z + Math.sin(a) * bend * t * t]
    const [m, e] = [at(0.55), at(1)]
    const sx = -Math.sin(a) * w
    const sz = Math.cos(a) * w
    p.push(x - sx, 0, z - sz, x + sx, 0, z + sz, m[0] + sx, m[1], m[2] + sz, x - sx, 0, z - sz, m[0] + sx, m[1], m[2] + sz, m[0] - sx, m[1], m[2] - sz, m[0] - sx, m[1], m[2] - sz, m[0] + sx, m[1], m[2] + sz, ...e)
    for (let j = 0; j < 9; j++) {
      const k = 0.7 + hash(i, j) * 0.4
      col.push(0.36 * k, 0.36 * k, 0.15 * k)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
  geo.computeVertexNormals()
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.9 })
  sway(mat, 'position.y * 0.22')
  const N = 2600
  const inst = new THREE.InstancedMesh(geo, mat, N)
  const m = new THREE.Matrix4()
  for (let i = 0; i < N; i++) {
    const x = (hash(i, 11) - 0.5) * 190
    const z = 129 + hash(i, 12) ** 1.6 * 34
    const s = 0.7 + hash(i, 13) * 0.9
    const patch = noise(x * 0.14, z * 0.14) > 0.42 ? 1 : 0
    m.makeRotationY(hash(i, 14) * 6.28).scale(new THREE.Vector3(s, s, s).multiplyScalar(patch)).setPosition(x, landHeight(x, z) - 0.03, z)
    inst.setMatrixAt(i, m)
  }
  inst.frustumCulled = false
  scene.add(inst)
}
