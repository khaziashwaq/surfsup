import * as THREE from 'three'
import { noiseGLSL, sandHeight } from './shore'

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
  const canopy = step(hills + capes, 5, 16) * (noise(x * 0.16, z * 0.16) * 5 + noise(x * 0.4, z * 0.4) * 2.4)
  return sandHeight(x, z) + dune + hills + capes + canopy
}

export function makeLand(scene: THREE.Scene) {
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
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = position;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW;\n${noiseGLSL}\nfloat wetness = 0.0; float veg = 0.0;`)
      .replace('#include <color_fragment>', /* glsl */ `
        float d0 = length(vW - cameraPosition), near = 1.0 - smoothstep(6.0, 40.0, d0);
        float grain = hash(floor(vW.xz * 420.0)) * near + 0.5 * (1.0 - near), mid = fbm(vW.xz * 0.9), big = fbm(vW.xz * 0.09);
        wetness = 1.0 - smoothstep(0.12, 0.55, vW.y + (mid - 0.5) * 0.16);
        vec3 dry = mix(vec3(0.60, 0.455, 0.295), vec3(0.72, 0.585, 0.41), big) * (0.80 + 0.22 * mid + 0.18 * grain);
        vec3 sand = mix(dry, dry * vec3(0.40, 0.38, 0.37), wetness);
        // Seaweed and shell line left by the last high tide.
        float line = 1.0 - smoothstep(0.0, 0.05, abs(vW.y - 0.86 - (big - 0.5) * 0.35));
        sand = mix(sand, vec3(0.10, 0.075, 0.045), line * smoothstep(0.50, 0.72, fbm(vW.xz * 2.6)) * 0.8);
        veg = smoothstep(3.3, 4.6, vW.y + (mid - 0.5) * 2.4);
        float leafy = fbm(vW.xz * 0.45 + vW.y * 0.2), tone = fbm(vW.xz * 0.035 + 8.0);
        vec3 green = mix(vec3(0.020, 0.042, 0.016), vec3(0.085, 0.125, 0.035), leafy * 0.75 + tone * 0.45);
        float cliff = smoothstep(0.62, 0.42, normalize(cross(dFdx(vW), dFdy(vW))).y * (gl_FrontFacing ? 1.0 : -1.0)) * smoothstep(14.0, 4.0, vW.y);
        green = mix(green, vec3(0.20, 0.155, 0.115) * (0.6 + leafy), cliff);
        diffuseColor.rgb = mix(sand, green, veg);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(1.0, 0.16, wetness * wetness * (1.0 - veg));')
      .replace('#include <normal_fragment_maps>', /* glsl */ `
        {
          // Footprints, wind ripples and grain close by; tree crowns far off.
          float e = 0.02; vec2 q = vW.xz;
          vec2 g1 = vec2(fbm((q + vec2(e, 0.0)) * 3.2) - fbm(q * 3.2), fbm((q + vec2(0.0, e)) * 3.2) - fbm(q * 3.2)) / e * 0.10 * (1.0 - wetness) * (1.0 - smoothstep(8.0, 45.0, d0));
          vec2 g2 = vec2(grain - 0.5, hash(floor(q * 420.0) + 7.0) - 0.5) * 0.35 * near * (1.0 - wetness);
          float e2 = 0.5; vec2 g3 = vec2(fbm((q + vec2(e2, 0.0)) * 0.45) - leafy, fbm((q + vec2(0.0, e2)) * 0.45) - leafy) / e2 * 3.2;
          vec2 g = mix(g1 + g2, g3, veg);
          normal = normalize(normal - (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz);
        }`)
      .replace('#include <opaque_fragment>', `outgoingLight = mix(outgoingLight, vec3(0.62, 0.70, 0.78), 1.0 - exp(-d0 * d0 / 1.5e6));\n#include <opaque_fragment>`)
  }
  const land = new THREE.Mesh(geo, mat)
  land.receiveShadow = true
  land.frustumCulled = false
  scene.add(land)
  palms(scene)
  grass(scene)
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

function palms(scene: THREE.Scene) {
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
    inst.castShadow = true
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

function grass(scene: THREE.Scene) {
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
