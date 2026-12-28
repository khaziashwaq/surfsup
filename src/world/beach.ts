import * as THREE from 'three'
import { smoothstep } from '../core/math'
import { SHORE_Z } from '../ocean/seabed'
import { airGLSL, outdoors } from './air'
import { noiseMapGLSL } from './noise'
import { GRID, hash, landHeight, noise } from './terrain'

export type Spot = { x: number; z: number; size: number; turn: number; y?: number; tip?: number }

/** Scanned things lying about: lit by the scene, darkened by the hills' shadow, soaked below the splash line (0 for what lies under water), seen through the same air. */
export function outside(from: THREE.Material, light: THREE.Texture, tint: string, wetTo: number, grey: number) {
  const mat = (from as THREE.MeshStandardMaterial).clone()
  mat.color.set(tint)
  // Without this, three.js takes every material made here for the same one and draws them all like the first.
  mat.customProgramCacheKey = () => `outside ${wetTo} ${grey}`
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, outdoors, { uLight: { value: light } })
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = (instanceMatrix * vec4(position, 1.0)).xyz;')
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vAt; uniform sampler2D uLight;\n${noiseMapGLSL}\n${airGLSL}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float damp = ${wetTo > 0 ? `1.0 - smoothstep(${(wetTo * 0.4).toFixed(2)}, ${wetTo.toFixed(2)}, vAt.y + (vnoise(vAt.xz * 3.0) - 0.5) * 0.3)` : '0.0'}; // under water nothing glistens
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.4, 0.5, 0.1))) * vec3(1.04, 1.0, 0.93), ${grey.toFixed(2)}) * (1.0 - 0.45 * damp); roughnessFactor = mix(roughnessFactor, 0.25, damp);`)
      .replace('#include <opaque_fragment>', `
        outgoingLight *= mix(0.3, 1.0, texture2D(uLight, (vAt.xz - vec2(${GRID.x.toFixed(1)}, ${GRID.z.toFixed(1)})) / vec2(${(GRID.w * GRID.cell).toFixed(1)}, ${(GRID.h * GRID.cell).toFixed(1)})).r);
        #include <opaque_fragment>
        gl_FragColor.rgb = haze(gl_FragColor.rgb, vAt);`)
  }
  return mat
}

export function scatter(scene: THREE.Object3D, shapes: THREE.Mesh[], spots: Spot[], material: (from: THREE.Material) => THREE.Material) {
  const m = new THREE.Matrix4()
  return shapes.flatMap((shape, k) => {
    const mine = spots.filter((_, i) => i % shapes.length === k)
    if (!mine.length) return []
    shape.updateWorldMatrix(true, false)
    const geo = shape.geometry.clone()
    // Packed whole-number positions would lose their scale here, so work in plain ones.
    const p = shape.geometry.attributes.position
    const plain = new THREE.Float32BufferAttribute(p.count * 3, 3)
    const v = new THREE.Vector3()
    for (let i = 0; i < p.count; i++) plain.setXYZ(i, ...v.fromBufferAttribute(p, i).applyMatrix4(shape.matrixWorld).toArray())
    geo.setAttribute('position', plain)
    geo.computeVertexNormals()
    // Where two thin faces share a corner their normals cancel. A direction of no length lights up as a black hole.
    const n = geo.attributes.normal
    for (let i = 0; i < n.count; i++) if (v.fromBufferAttribute(n, i).lengthSq() < 0.01) n.setXYZ(i, 0, 1, 0)
    geo.computeBoundingBox()
    const c = geo.boundingBox!.getCenter(v)
    geo.translate(-c.x, -c.y, -c.z)
    const inst = new THREE.InstancedMesh(geo, material(shape.material as THREE.Material), mine.length)
    mine.forEach((s, i) => {
      m.makeRotationFromEuler(new THREE.Euler(s.tip ?? 0, s.turn, 0, 'YXZ')).scale(new THREE.Vector3(s.size, s.size * (0.85 + 0.4 * hash(i, k + 50)), s.size)).setPosition(s.x, s.y ?? landHeight(s.x, s.z), s.z)
      inst.setMatrixAt(i, m)
    })
    inst.receiveShadow = true
    inst.computeBoundingSphere()
    scene.add(inst)
    return [inst]
  })
}

export const meshes = (g: THREE.Object3D) => {
  const out: THREE.Mesh[] = []
  g.traverse((o) => (o as THREE.Mesh).isMesh && out.push(o as THREE.Mesh))
  return out
}

/** Rocks in the shallows by the walk in, and tumbled along the foot of the cliffs. */
export function boulders(scene: THREE.Object3D, rocks: THREE.Group, light: THREE.Texture) {
  const spots: Spot[] = []
  const add = (x: number, z: number, size: number, i: number) => spots.push({ x, z, size, turn: hash(i, 40) * 6.28, tip: (hash(i, 41) - 0.5) * 0.5, y: Math.max(landHeight(x, z), -0.9) + size * 0.12 })
  ;[
    [-10.2, 103.6, 0.75], [-12.4, 104.6, 1.15], [-11.4, 102.2, 0.5], [-8.6, 103.0, 0.35], [-15.0, 103.2, 0.9],
    [5.6, 101.8, 0.6], [6.9, 102.6, 1.0], [4.5, 101.0, 0.35], [8.4, 101.9, 0.75], [17.6, 105.4, 1.2],
  ].forEach(([x, z, s], i) => add(x, z, s, i))
  for (let i = 10; spots.length < 190 && i < 90000; i++) {
    const x = (hash(i, 31) - 0.5) * 1100
    const z = -150 + hash(i, 32) * 270
    if (Math.abs(x) < 190) continue
    const y = landHeight(x, z)
    if (y > -1.4 && y < 3.5) add(x, z, 1.1 + 6.5 * hash(i, 33) ** 2.2, i)
  }
  return scatter(scene, meshes(rocks), spots, (m) => outside(m, light, '#8b8780', 1.5, 0.2))
}

/** Whole trunks thrown up by old storms, and sticks along the tide line. */
export function driftwood(scene: THREE.Object3D, wood: THREE.Group[], light: THREE.Texture) {
  const logs: Spot[] = [
    { x: -6.2, z: 119.5, size: 1.25, turn: 0.35 }, { x: 10.5, z: 118.6, size: 1.35, turn: 2.7 }, { x: 19.5, z: 116.8, size: 0.75, turn: 0.9 }, { x: -19, z: 118.2, size: 1.7, turn: -0.2 },
  ]
  for (let i = 0; i < 34; i++) {
    const x = (hash(i, 61) - 0.5) * 340
    if (Math.abs(x) < 22) continue
    logs.push({ x, z: 116 + 8 * hash(i, 62), size: 0.8 + 1.7 * hash(i, 63), turn: (hash(i, 64) - 0.5) * 1.9 })
  }
  const sticks: Spot[] = []
  for (let i = 0; i < 260; i++) {
    const x = (hash(i, 71) - 0.5) * 260
    const z = SHORE_Z + 11.5 + 7 * hash(i, 72) ** 1.5 + 1.4 * Math.sin(x * 0.07)
    if (noise(x * 0.12, 4) < 0.38) continue
    sticks.push({ x, z, size: 0.45 + 0.9 * hash(i, 73), turn: hash(i, 74) * 6.28 })
  }
  logs.forEach((s) => (s.y = landHeight(s.x, s.z) + 0.10 * s.size))
  sticks.forEach((s) => (s.y = landHeight(s.x, s.z) + 0.035 * s.size))
  const [a, b, twigs] = wood
  const bleached = (tint: string) => (m: THREE.Material) => outside(m, light, tint, 0.3, 0.78)
  return [...scatter(scene, [...meshes(a), ...meshes(b)], logs, bleached('#e4ddd2')), ...scatter(scene, meshes(twigs), sticks, bleached('#d8cdbd'))]
}

/** Dune grass: arching blades, green at the foot and straw at the tip, each tuft leaning with the wind. */
export function beachGrass(scene: THREE.Object3D, count: number) {
  const p: number[] = []
  const k: number[] = []
  const index: number[] = []
  for (let i = 0; i < 38; i++) {
    const a = i * 2.39996
    const r = 0.02 + 0.13 * Math.sqrt(hash(i, 1))
    const h = 0.45 + 0.6 * hash(i, 2)
    const bend = (0.12 + 0.6 * hash(i, 5)) * h
    const w = 0.0062 + 0.004 * hash(i, 6)
    const first = p.length / 3
    for (let s = 0; s <= 2; s++) {
      const t = s / 2
      const out = r + bend * t * t
      const wide = w * (1 - 0.92 * t * t)
      const y = h * t * (1 - 0.35 * (bend / h) * t)
      for (const e of [-1, 1]) {
        p.push(Math.cos(a) * out - Math.sin(a) * wide * e, y, Math.sin(a) * out + Math.cos(a) * wide * e)
        k.push(t, hash(i, 9), a)
      }
      if (s) index.push(first + s * 2 - 2, first + s * 2 - 1, first + s * 2, first + s * 2 - 1, first + s * 2 + 1, first + s * 2)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
  geo.setAttribute('aBlade', new THREE.Float32BufferAttribute(k, 3))
  geo.setIndex(index)
  const mat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...outdoors },
    vertexShader: /* glsl */ `
      attribute vec3 aBlade; uniform float uClock; varying vec3 vW; varying vec3 vN; varying vec3 vB;
      void main() {
        vec4 w = instanceMatrix * vec4(position, 1.0); float ph = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.2;
        float gust = 0.55 + 0.45 * sin(uClock * 0.9 + ph), k = aBlade.x * aBlade.x;
        w.x += k * (0.10 * gust + 0.05 * sin(uClock * 4.1 + ph * 5.0 + aBlade.y * 6.0) * gust); w.z += k * 0.16 * gust; // the breeze comes in off the sea
        vW = w.xyz; vB = vec3(aBlade.xy, fract(ph * 3.7)); vN = normalize(mat3(instanceMatrix) * vec3(cos(aBlade.z) * 0.6, 0.8, sin(aBlade.z) * 0.6));
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${noiseMapGLSL}
      ${airGLSL}
      varying vec3 vW; varying vec3 vN; varying vec3 vB;
      void main() {
        float dry = clamp(vB.y * 0.9 + vB.x * 0.55 + vB.z * 0.35 - 0.45, 0.0, 1.0);
        vec3 base = mix(vec3(0.075, 0.105, 0.030), vec3(0.34, 0.27, 0.13), dry) * (0.75 + 0.5 * vB.y);
        float open = mix(0.25, 1.0, smoothstep(0.0, 0.6, vB.x)), nl = dot(normalize(vN), uSunDir);
        vec3 col = base * open * (uSunCol * (max(nl, 0.0) * 0.7 + 0.22) + uSkyCol * 0.95);
        gl_FragColor = vec4(haze(col, vW), 1.0);
      }`,
  })
  const at: THREE.Matrix4[] = []
  for (let i = 0; at.length < count && i < count * 40; i++) {
    const x = (hash(i, 11) - 0.5) * 300
    const z = 122 + 34 * hash(i, 12)
    const y = landHeight(x, z)
    // Thickest on the seaward face of the dunes, in patches.
    const like = smoothstep(2.2, 3.1, y) * (1 - smoothstep(5.2, 6.5, y)) * smoothstep(0.42, 0.66, noise(x * 0.11, z * 0.13 + 4))
    if (hash(i, 13) > like) continue
    const s = 0.65 + 0.75 * hash(i, 15)
    at.push(new THREE.Matrix4().makeRotationY(hash(i, 14) * 6.28).scale(new THREE.Vector3(s, s, s)).setPosition(x, y - 0.03, z))
  }
  const inst = new THREE.InstancedMesh(geo, mat, at.length)
  at.forEach((m, i) => inst.setMatrixAt(i, m))
  inst.computeBoundingSphere()
  scene.add(inst)
  return inst
}
