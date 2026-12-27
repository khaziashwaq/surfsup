import * as THREE from 'three'
import { smoothstep } from '../core/math'
import { airGLSL, outdoors } from './air'
import { noiseMapGLSL } from './noise'
import { hash, landHeight, noise } from './terrain'

const HEIGHT = 9.5
const UP = new THREE.Vector3(0, 1, 0)

/** Triangles with the few numbers the shader needs: colour, openness to the light, how far along a frond, stiffness. */
class Build {
  p: number[] = []; n: number[] = []; uv: number[] = []; c: number[] = []; k: number[] = []; i: number[] = []
  vertex(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: number[], open: number, loose: number, leaf: number) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v); this.c.push(...c); this.k.push(open, loose, leaf)
    return this.p.length / 3 - 1
  }
  geometry() {
    const g = new THREE.BufferGeometry()
    const set = (name: string, a: number[], size: number) => g.setAttribute(name, new THREE.Float32BufferAttribute(a, size))
    set('position', this.p, 3); set('normal', this.n, 3); set('uv', this.uv, 2); set('aTint', this.c, 3); set('aKind', this.k, 3)
    g.setIndex(this.i)
    return g
  }
}

/** A coconut palm: ringed trunk on a swollen foot, some two dozen fronds of separate leaflets, dead ones hanging, and nuts. */
function palm(seed: number, step: number) {
  const b = new Build()
  const rnd = (i: number, k: number) => hash(i + seed * 57.3, k + 3.7)
  const lean = 1.4 + 2.2 * rnd(1, 1)
  const curve = (t: number) => new THREE.Vector3(lean * (0.25 * t + 0.75 * t * t) + 0.18 * Math.sin(t * 5 + seed), HEIGHT * t, 0.35 * Math.sin(t * 2.4 + seed * 2))
  // --- trunk ---
  const rings = 40
  const sides = 9
  for (let i = 0; i <= rings; i++) {
    const t = i / rings
    const c = curve(t)
    const r = 0.115 + 0.05 * (1 - t) + 0.17 * Math.exp(-t * 16) + 0.05 * smoothstep(0.95, 1, t)
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2
      const n = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
      b.vertex(c.clone().addScaledVector(n, r * (1 + 0.06 * Math.sin(a * 3 + i))), n, s / sides * 1.0, t * 7, [1, 1, 1], 0.35 + 0.65 * smoothstep(1, 0.8, t), 0, 0)
      if (i < rings && s < sides) {
        const k = i * (sides + 1) + s
        b.i.push(k, k + sides + 1, k + 1, k + 1, k + sides + 1, k + sides + 2)
      }
    }
  }
  const top = curve(1)
  // --- fronds ---
  const fronds = 25
  for (let f = 0; f < fronds; f++) {
    const age = f / (fronds - 1) // young ones stand up, old ones hang
    const dead = age > 0.9
    const a = f * 2.39996 + rnd(f, 5) * 0.4
    const out = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    const side = new THREE.Vector3(-out.z, 0, out.x)
    const len = (dead ? 2.9 : 3.9 + 0.9 * rnd(f, 6)) * (0.75 + 0.25 * smoothstep(0, 0.2, age))
    const rise = 1.35 - age * 1.95 + (rnd(f, 7) - 0.5) * 0.25
    const curl = dead ? 0.7 : 1.35 + 0.5 * rnd(f, 8)
    const twist = (rnd(f, 9) - 0.5) * 0.9
    const ribs: { p: THREE.Vector3; d: THREE.Vector3; u: THREE.Vector3; s: THREE.Vector3 }[] = []
    const p = top.clone().addScaledVector(out, 0.1)
    const parts = 14
    for (let i = 0; i <= parts; i++) {
      const t = i / parts
      const pitch = Math.max(-1.5, rise - curl * t ** 1.3)
      const d = out.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(UP, Math.sin(pitch))
      const u = UP.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(out, -Math.sin(pitch))
      const w = twist * t
      ribs.push({ p: p.clone(), d, s: side.clone().multiplyScalar(Math.cos(w)).addScaledVector(u, Math.sin(w)), u: u.clone().multiplyScalar(Math.cos(w)).addScaledVector(side, -Math.sin(w)) })
      p.addScaledVector(d, len / parts)
    }
    const at = (t: number) => {
      const x = Math.min(parts - 1e-4, t * parts)
      const i = Math.floor(x)
      const [m, n] = [ribs[i], ribs[i + 1]]
      const mix = (k: 'p' | 'd' | 'u' | 's') => m[k].clone().lerp(n[k], x - i)
      return { p: mix('p'), d: mix('d').normalize(), u: mix('u').normalize(), s: mix('s').normalize() }
    }
    const stem = dead ? [0.20, 0.13, 0.06] : [0.24, 0.23, 0.07]
    let last = -1
    for (let i = 0; i <= parts; i++) {
      const { p: q, s, u } = ribs[i]
      const w = 0.045 * (1 - 0.85 * (i / parts))
      const l = b.vertex(q.clone().addScaledVector(s, w), u, 0, 0, stem, 0.7, i / parts, 0.4)
      b.vertex(q.clone().addScaledVector(s, -w), u, 0, 0, stem, 0.7, i / parts, 0.4)
      if (last >= 0) b.i.push(last, last + 1, l, last + 1, l + 1, l)
      last = l
    }
    const pairs = Math.round((dead ? 26 : 46) / step)
    for (let i = 0; i < pairs; i++) for (const s of [-1, 1]) {
      const k = f * 200 + i * 2 + (s > 0 ? 1 : 0)
      if (dead && rnd(k, 1) < 0.25) continue
      const t = 0.11 + 0.89 * ((i + 0.5 * (s > 0 ? 1 : 0) + 0.3 * rnd(k, 2)) / pairs)
      const j = at(Math.min(1, t))
      const l = (0.20 + 0.78 * Math.sin(Math.min(1, t * 1.25 + 0.12) * 2.2)) * (1.02 - 0.5 * t * t) * (0.85 + 0.3 * rnd(k, 3)) * (dead ? 0.7 : 1)
      // They leave the stem in a shallow V, sweep forward, then their own weight pulls the tips down.
      const dir = j.s.clone().multiplyScalar(s).addScaledVector(j.d, 0.55 + 0.7 * t).addScaledVector(j.u, dead ? -0.4 : 0.34 - 0.25 * age).normalize()
      const w = 0.030 * step ** 0.75 * (0.8 + 0.4 * rnd(k, 4))
      const yellow = Math.min(1, smoothstep(0.45, 1, age) * 0.7 + 0.35 * rnd(k, 5) * t)
      const shade = 0.8 + 0.4 * rnd(k, 6)
      const tint = dead ? [0.21 * shade, 0.135 * shade, 0.065 * shade] : [(0.050 + 0.15 * yellow) * shade, (0.092 + 0.085 * yellow) * shade, (0.020 + 0.018 * yellow) * shade]
      const open = (0.35 + 0.65 * smoothstep(0.0, 0.5, t)) * (1 - 0.45 * age)
      const c = j.p.clone()
      const d = dir.clone()
      const seg = step > 1 ? 2 : 3
      let prev = -1
      for (let m = 0; m <= seg; m++) {
        const v = m / seg
        const wide = w * (m === seg ? 0.12 : v === 0 ? 0.7 : 1)
        const across = new THREE.Vector3().crossVectors(d, j.u).normalize()
        const n = new THREE.Vector3().crossVectors(across, d).normalize()
        const first = b.vertex(c.clone().addScaledVector(across, wide), n, 0, v, tint, open, t + v * 0.3, 1)
        b.vertex(c.clone().addScaledVector(across, -wide), n, 1, v, tint, open, t + v * 0.3, 1)
        if (prev >= 0) b.i.push(prev, prev + 1, first, prev + 1, first + 1, first)
        prev = first
        c.addScaledVector(d, l / seg)
        d.addScaledVector(UP, -(dead ? 0.8 : 0.38 + 0.35 * rnd(k, 7)) * (1.5 / seg)).normalize()
      }
    }
  }
  // --- coconuts ---
  const nut = new THREE.SphereGeometry(0.13, 7, 5)
  for (let i = 0; i < 9; i++) {
    const a = i * 2.4
    const from = b.p.length / 3
    const c = new THREE.Vector3(top.x + Math.cos(a) * 0.26, top.y - 0.12 - 0.16 * (i % 3), top.z + Math.sin(a) * 0.26)
    const ripe = rnd(i, 60)
    for (let v = 0; v < nut.attributes.position.count; v++) {
      const n = new THREE.Vector3().fromBufferAttribute(nut.attributes.normal, v)
      b.vertex(new THREE.Vector3().fromBufferAttribute(nut.attributes.position, v).multiply(new THREE.Vector3(1, 1.25, 1)).add(c), n, 0, 0, ripe < 0.5 ? [0.10, 0.12, 0.03] : [0.17, 0.10, 0.04], 0.45, 0, 0.4)
    }
    b.i.push(...Array.from(nut.index!.array, (q) => q + from))
  }
  return b.geometry()
}

/** Where they stand: in loose groves along the top of the beach, with gaps to see the hills through. */
function groves(count: number) {
  const spots: { x: number; z: number; s: number; turn: number }[] = []
  const add = (x: number, z: number, s: number, i: number) => {
    if (spots.some((o) => Math.hypot(o.x - x, o.z - z) < 1.6)) return
    // Most lean out towards the light over the water.
    spots.push({ x, z, s, turn: Math.PI / 2 + (hash(i, 7) - 0.5) * 2.6 })
  }
  ;[[-9, 131, 1], [-13.5, 133.5, 0.86], [-11.5, 136, 1.12], [13, 132, 1.08], [26, 136, 0.95], [23.5, 133, 0.8]].forEach(([x, z, s], i) => add(x, z, s, i))
  for (let i = 10; spots.length < count && i < 4000; i++) {
    const x = (hash(i, 1) - 0.5) * 620
    const z = 129 + 34 * hash(i, 2) ** 1.3
    const y = landHeight(x, z)
    if (y < 2.6 || y > 11 || noise(x * 0.035, 7) < 0.40 + 0.35 * hash(i, 3)) continue
    add(x, z, 0.72 + 0.62 * hash(i, 4), i)
  }
  return spots
}

export function makePalms(scene: THREE.Object3D, bark: THREE.Texture, count: number, fine: boolean) {
  bark.wrapS = bark.wrapT = THREE.RepeatWrapping
  bark.colorSpace = THREE.SRGBColorSpace
  bark.anisotropy = 4
  const material = new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...outdoors, uBark: { value: bark } },
    vertexShader: /* glsl */ `
      attribute vec3 aTint; attribute vec3 aKind; uniform float uClock;
      varying vec3 vN; varying vec3 vW; varying vec3 vTint; varying vec3 vKind; varying vec2 vUv;
      void main() {
        vec3 p = position; float ph = instanceMatrix[3].x * 0.7 + instanceMatrix[3].z, h = p.y / ${HEIGHT.toFixed(1)};
        float gust = 0.6 + 0.4 * sin(uClock * 0.43 + ph * 0.1);
        // The trunk bows, the fronds ride up and down on it, and every leaflet trembles.
        vec2 bow = vec2(sin(uClock * 1.0 + ph), cos(uClock * 0.8 + ph) - 0.6) * 0.16 * gust * h * h;
        float ride = aKind.y * aKind.y * gust;
        p.y += ride * 0.22 * sin(uClock * 1.7 + ph + atan(p.z, p.x) * 2.0);
        p.xz += bow + ride * 0.10 * vec2(sin(uClock * 2.3 + p.y * 2.0 + ph), cos(uClock * 2.0 + p.x * 3.0));
        p += normal * 0.02 * step(0.9, aKind.z) * uv.y * sin(uClock * 7.0 + p.x * 9.0 + p.z * 7.0) * gust;
        vec4 w = instanceMatrix * vec4(p, 1.0);
        vN = mat3(instanceMatrix) * normal; vW = w.xyz; vTint = aTint; vKind = aKind; vUv = uv;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${noiseMapGLSL}
      ${airGLSL}
      uniform sampler2D uBark; varying vec3 vN; varying vec3 vW; varying vec3 vTint; varying vec3 vKind; varying vec2 vUv;
      void main() {
        vec3 V = normalize(cameraPosition - vW), n = normalize(vN); if (dot(n, V) < 0.0) n = -n;
        float leaf = step(0.9, vKind.z), wood = step(vKind.z, 0.1), nl = dot(n, uSunDir);
        vec3 base = vTint;
        if (wood > 0.5) {
          vec3 b = texture2D(uBark, vUv).rgb;
          float ring = fract(vUv.y * 5.7 + 0.12 * sin(vUv.x * 12.6)); // scars of fallen fronds
          base = b * vec3(0.62, 0.55, 0.47) * mix(0.55, 1.0, smoothstep(0.0, 0.16, ring)) * mix(0.75, 1.0, smoothstep(0.0, 0.8, vUv.y));
          n = normalize(n + vec3(0.0, 0.35 * (ring - 0.5), 0.0)); nl = dot(n, uSunDir);
        }
        // The two halves of a leaflet fold along the middle.
        base *= mix(1.0, 0.78 + 0.44 * smoothstep(0.35, 0.65, vUv.x), leaf);
        float front = max(nl, 0.0), back = max(-nl, 0.0) * leaf;
        vec3 col = base * (uSunCol * vKind.x * (front * 0.95 + 0.04) + uSkyCol * vKind.x * (0.65 + 0.35 * n.y) + vec3(0.10, 0.085, 0.06) * (0.5 - 0.5 * n.y));
        col += base * vec3(1.25, 1.35, 0.5) * uSunCol * back * vKind.x * 0.75; // light glowing through the blade
        vec3 H = normalize(uSunDir + V);
        col += uSunCol * pow(max(dot(n, H), 0.0), 34.0) * leaf * 0.055 * vKind.x; // waxy
        col += uSkyCol * leaf * 0.035 * pow(1.0 - max(dot(n, V), 0.0), 3.0) * vKind.x;
        gl_FragColor = vec4(haze(col, vW), 1.0);
      }`,
  })
  const spots = groves(count)
  const m = new THREE.Matrix4()
  const kinds = fine ? 3 : 2
  const made: THREE.InstancedMesh[] = []
  for (const close of [true, false]) for (let k = 0; k < kinds; k++) {
    const mine = spots.filter((s, i) => i % kinds === k && (fine && Math.abs(s.x) < 75) === close)
    if (!mine.length) continue
    const inst = new THREE.InstancedMesh(palm(k + 1, close ? 1 : 2.2), material, mine.length)
    mine.forEach((s, i) => {
      m.makeRotationY(s.turn).scale(new THREE.Vector3(s.s, s.s * (0.9 + 0.35 * hash(i, 8 + k)), s.s)).setPosition(s.x, landHeight(s.x, s.z) - 0.12, s.z)
      inst.setMatrixAt(i, m)
    })
    inst.computeBoundingSphere()
    scene.add(inst)
    made.push(inst)
  }
  return made
}
