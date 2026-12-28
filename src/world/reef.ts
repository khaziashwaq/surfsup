import * as THREE from 'three'
import { sandGLSL, noiseGLSL, sandHeight } from '../ocean/seabed'
import { outside, scatter, meshes, type Spot } from './beach'
import { shared } from './light'
import { hash, noise } from './terrain'

/** Coral further off than this, in metres, is lost in the blue. */
const REACH = 20
const MOST = 48 // of one kind at once

/** What lives on the bottom of the bay. Only drawn while the lens is under water. */
export class Reef {
  readonly group = new THREE.Group()
  private clock = { value: 0 }
  private home = { value: new THREE.Vector4() } // where the shoals are heading past: x, y, z, since when

  private coral: { mesh: THREE.InstancedMesh; all: THREE.Matrix4[]; lift: number }[] = []
  private near = new THREE.Vector2(Infinity, 0) // where the coral was last laid out for

  constructor(parent: THREE.Object3D, rocks: THREE.Group, coral: THREE.Group, light: THREE.Texture, amount: number) {
    // Reef heads in clusters, half sunk in the sand.
    const spots: Spot[] = []
    for (let i = 0; spots.length < 300 && i < 9000; i++) {
      const x = (hash(i, 91) - 0.5) * 330
      const z = -45 + 122 * hash(i, 92)
      if (noise(x * 0.06, z * 0.06 + 3) < 0.55 + 0.2 * hash(i, 93)) continue
      const bed = sandHeight(x, z)
      const size = Math.min(0.35 + 1.1 * hash(i, 94) ** 2, -bed * 0.34)
      if (size > 0.2) spots.push({ x, z, size, turn: hash(i, 95) * 6.28, tip: (hash(i, 96) - 0.5) * 0.7, y: bed + size * 0.16 })
    }
    scatter(this.group, meshes(rocks), spots, (m) => outside(m, light, '#8f7f6b', 0, 0.35))
    this.plant(coral, spots, light)
    this.group.add(this.grass(Math.round(2600 * amount)), this.fish(Math.round(150 * amount)))
    parent.add(this.group)
  }

  update(time: number, seen: boolean, at: { x: number; z: number }) {
    this.clock.value = time
    this.group.visible = seen
    if (seen && Math.hypot(at.x - this.near.x, at.z - this.near.y) > 5) this.gather(at.x, at.z)
  }

  /** Coral grows on and round the rock heads, a few kinds to a head, and in gardens of its own on the sand. */
  private plant(coral: THREE.Group, heads: Spot[], light: THREE.Texture) {
    const shapes = meshes(coral)
    this.coral = shapes.map((shape) => {
      shape.updateWorldMatrix(true, false)
      const skin = outside(shape.material as THREE.Material, light, '#ffffff', 0, 0)
      skin.color.setRGB(4.6, 1.7, 1.8) // what the water takes out of them, given back
      const mesh = new THREE.InstancedMesh(shape.geometry, skin, MOST)
      mesh.frustumCulled = false
      mesh.name = 'coral'
      mesh.count = 0
      this.group.add(mesh)
      // How far its middle has to be from the sand for its foot to be buried.
      const box = new THREE.Box3().setFromObject(shape)
      return { mesh, all: [], lift: -box.min.y - 0.24 * (box.max.y - box.min.y) }
    })
    const spin = new THREE.Euler()
    const at = new THREE.Vector3()
    const sit = (k: number, x: number, z: number, y: number, size: number, i: number) => {
      const s = size * (0.75 + 0.5 * hash(i, 105))
      spin.set((hash(i, 106) - 0.5) * 0.5, hash(i, 107) * 6.28, (hash(i, 108) - 0.5) * 0.5, 'YXZ')
      const m = new THREE.Matrix4().makeRotationFromEuler(spin).scale(new THREE.Vector3(s, s, s)).setPosition(at.set(x, y + this.coral[k].lift * s, z))
      this.coral[k].all.push(m.multiply(shapes[k].matrixWorld))
    }
    heads.forEach((head, h) => {
      const kinds = Math.floor(hash(h, 100) * shapes.length)
      const many = 3 + Math.floor(5 * hash(h, 101))
      for (let j = 0; j < many; j++) {
        const i = h * 16 + j
        const a = hash(i, 102) * 6.28
        const out = head.size * (0.25 + 0.9 * hash(i, 103))
        const x = head.x + Math.cos(a) * out
        const z = head.z + Math.sin(a) * out
        const bed = sandHeight(x, z)
        const size = Math.min(0.55, 0.24 + head.size * 0.26, -bed * 0.18)
        // Those nearer the middle stand on the rock.
        const lift = head.size * 0.42 * Math.max(0, 1 - (out / head.size) ** 2)
        if (size > 0.12) sit((kinds + (j % 3)) % shapes.length, x, z, bed + lift, size, i)
      }
    })
    // Gardens: crowded in the middle, thinning out to sand, with channels between.
    for (let g = 0; g < 64; g++) {
      const cx = (hash(g, 110) - 0.5) * 200
      const cz = 2 + 62 * hash(g, 111)
      const wide = 2.2 + 3.4 * hash(g, 112)
      const kinds = Math.floor(hash(g, 113) * shapes.length)
      for (let j = 0; j < 9 * wide; j++) {
        const i = 9000 + g * 64 + j
        const a = hash(i, 114) * 6.28
        const out = wide * hash(i, 115) ** 0.8
        const x = cx + Math.cos(a) * out
        const z = cz + Math.sin(a) * out
        const bed = sandHeight(x, z)
        const size = Math.min((0.28 + 0.4 * hash(i, 116) ** 1.5) * (1.15 - (0.6 * out) / wide), -bed * 0.2)
        // Mostly two or three kinds together, with a stranger among them.
        const k = hash(i, 117) < 0.75 ? kinds + (j % 3) : Math.floor(hash(i, 118) * 8)
        if (size > 0.1) sit(k % shapes.length, x, z, bed, size, i)
      }
    }
  }

  /** Lays out only what is close enough to be seen through the water. */
  private gather(x: number, z: number) {
    this.near.set(x, z)
    for (const { mesh, all } of this.coral) {
      let n = 0
      for (const m of all) if (n < MOST && Math.hypot(m.elements[12] - x, m.elements[14] - z) < REACH) mesh.setMatrixAt(n++, m)
      mesh.count = n
      mesh.instanceMatrix.needsUpdate = true
    }
  }

  /** Shoals cross in front of someone who has just gone under. */
  visit(x: number, z: number, heading: number, time: number) {
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    this.home.value.set(x + fx * 7.5, sandHeight(x, z) + 1.0, z + fz * 7.5, time)
  }

  /** Meadows of sea grass, one patch repeated round the lens for ever. */
  private grass(count: number) {
    const p: number[] = []
    const k: number[] = []
    const index: number[] = []
    for (let i = 0; i < 9; i++) {
      const first = p.length / 3
      const h = 0.18 + 0.30 * hash(i, 1)
      for (let s = 0; s <= 4; s++) for (const e of [-1, 1]) {
        p.push(0.007 * e * (1 - 0.6 * (s / 4) ** 3), (h * s) / 4, 0)
        k.push(s / 4, i * 2.4, 0.03 + 0.10 * hash(i, 2))
        if (s && e > 0) {
          const b = first + s * 2
          index.push(b - 2, b - 1, b, b - 1, b + 1, b)
        }
      }
    }
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
    g.setAttribute('aBlade', new THREE.Float32BufferAttribute(k, 3))
    g.setIndex(index)
    g.instanceCount = count
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(count * 3).map(() => Math.random()), 3))
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...shared, uClock: this.clock },
      vertexShader: /* glsl */ `
        ${noiseGLSL}
        ${sandGLSL}
        attribute vec3 aBlade; attribute vec3 aSeed; uniform float uClock; varying vec3 vK; varying vec3 vN;
        void main() {
          const float BOX = 26.0;
          vec2 at = cameraPosition.xz + (fract(aSeed.xy - cameraPosition.xz / BOX) - 0.5) * BOX;
          float bed = sandHeight(at), far = length(at - cameraPosition.xz), grow = smoothstep(0.50, 0.60, vnoise(at * 0.13 + 40.0) * 0.7 + vnoise(at * 0.5) * 0.3) * smoothstep(-1.0, -1.7, bed) * smoothstep(13.0, 10.0, far) * smoothstep(1.3, 2.4, far) * (0.6 + 0.8 * aSeed.z);
          float a = aBlade.y + aSeed.z * 6.28; vec3 out1 = vec3(cos(a), 0.0, sin(a));
          float swell = sin(uClock * 1.1 + at.y * 0.35 + at.x * 0.1) + 0.35 * sin(uClock * 2.9 + at.x * 1.3 + aBlade.y);
          vec3 p = vec3(-out1.z, 0.0, out1.x) * position.x + vec3(0.0, position.y, 0.0) + out1 * aBlade.z * (0.35 + aBlade.x);
          p.z += aBlade.x * aBlade.x * position.y * 0.75 * swell; p.y -= abs(swell) * 0.12 * aBlade.x * position.y;
          vK = vec3(aBlade.x, aSeed.z, fract(aBlade.y)); vN = normalize(out1 + vec3(0.0, 0.7, 0.0));
          gl_Position = grow > 0.05 ? projectionMatrix * viewMatrix * vec4(vec3(at.x, bed - 0.01, at.y) + p * grow, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vK; varying vec3 vN; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uSunDir;
        void main() {
          vec3 base = mix(vec3(0.045, 0.085, 0.025), vec3(0.16, 0.19, 0.055), vK.x * 0.7 + 0.3 * vK.z) * mix(vec3(1.0), vec3(1.35, 0.95, 0.6), step(0.8, vK.y) * vK.x);
          gl_FragColor = vec4(base * (uSunCol * (0.30 + 0.35 * abs(dot(normalize(vN), uSunDir))) + uSkyCol) * mix(0.35, 1.0, vK.x), 1.0);
        }`,
    }))
    mesh.frustumCulled = false
    return mesh
  }

  /** Fusiliers: slim, blue-backed, with a yellow stripe and a forked tail. */
  private fish(count: number) {
    const p: number[] = []
    const n: number[] = []
    const index: number[] = []
    const rings = 11
    const sides = 8
    for (let i = 0; i <= rings; i++) {
      const t = i / rings // nose to the root of the tail
      const tall = 0.155 * Math.sin(Math.PI * Math.min(1, t * 0.93 + 0.035) ** 0.72) + 0.016
      for (let s = 0; s <= sides; s++) {
        const a = (s / sides) * Math.PI * 2
        p.push(Math.cos(a) * tall * 0.44, Math.sin(a) * tall, 0.42 - t * 0.8)
        n.push(Math.cos(a), Math.sin(a) * 0.45, 0.25 - 0.5 * t)
        if (i < rings && s < sides) {
          const k = i * (sides + 1) + s
          index.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1)
        }
      }
    }
    const fin = (...pts: [number, number, number][]) => {
      const first = p.length / 3
      for (const q of pts) p.push(...q), n.push(1, 0.2, 0)
      for (let i = 2; i < pts.length; i++) index.push(first, first + i - 1, first + i)
    }
    fin([0, 0.012, -0.36], [0, 0.05, -0.45], [0, 0.17, -0.60], [0, 0.06, -0.50], [0, 0, -0.455])
    fin([0, -0.012, -0.36], [0, 0, -0.455], [0, -0.06, -0.50], [0, -0.17, -0.60], [0, -0.05, -0.45])
    fin([0, 0.145, 0.12], [0, 0.205, 0.04], [0, 0.155, -0.16], [0, 0.085, -0.22])
    fin([0, -0.12, -0.06], [0, -0.165, -0.12], [0, -0.075, -0.24])
    fin([0.055, -0.03, 0.16], [0.10, -0.09, 0.03], [0.06, -0.05, 0.10])
    fin([-0.055, -0.03, 0.16], [-0.10, -0.09, 0.03], [-0.06, -0.05, 0.10])
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3))
    g.setIndex(index)
    g.instanceCount = count
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(count * 4).map(() => Math.random()), 4))
    const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: { ...shared, uClock: this.clock, uHome: this.home },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uClock; uniform vec4 uHome; varying vec3 vN; varying vec3 vP; varying vec3 vW;
        vec3 path(float t, float shoal) {
          float s = shoal < 0.5 ? 1.0 : -1.0;
          return vec3(s * (-6.0 + 1.5 * t) + sin(t * 0.7 + shoal * 3.0) * 1.2, 0.35 * sin(t * 0.5 + shoal * 2.0) + shoal * 0.35, -1.5 * shoal + 1.4 * cos(t * 0.45 + shoal));
        }
        void main() {
          float shoal = floor(aSeed.w * 2.0), t = uClock - uHome.w + (aSeed.x - 0.5) * 1.3, e = 0.06;
          vec3 off = (aSeed.xyz - 0.5) * vec3(1.2, 1.3, 2.6) + 0.10 * sin(uClock * vec3(1.3, 1.1, 0.9) + aSeed.yzx * 40.0);
          vec3 c = path(t, shoal), f = normalize(path(t + e, shoal) - c), r = normalize(cross(vec3(0.0, 1.0, 0.0), f)), u = cross(f, r);
          float size = 0.26 + 0.12 * aSeed.y, back = 0.42 - position.z;
          vec3 p = position; p.x += sin(uClock * (13.0 + 4.0 * aSeed.z) + aSeed.x * 40.0 - back * 6.5) * back * back * 0.13;
          vW = uHome.xyz + c + off + (r * p.x + u * p.y + f * p.z) * size; vN = r * normal.x + u * normal.y + f * normal.z; vP = position;
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vN; varying vec3 vP; varying vec3 vW; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uSunDir;
        void main() {
          vec3 V = normalize(cameraPosition - vW), n = normalize(vN); if (dot(n, V) < 0.0) n = -n;
          float up = vP.y / 0.15;
          vec3 base = mix(vec3(0.62, 0.70, 0.72), vec3(0.05, 0.20, 0.34), smoothstep(0.05, 0.55, up));
          base = mix(base, vec3(0.72, 0.56, 0.08), smoothstep(0.16, 0.10, abs(up - 0.32)) * step(vP.z, 0.30));
          base = mix(base, vec3(0.62, 0.50, 0.10), smoothstep(-0.36, -0.42, vP.z));
          vec2 eye = (vP.zy - vec2(0.325, 0.022)) / 0.021; float e = dot(eye, eye) * step(0.02, abs(vP.x));
          if (abs(vP.x) > 0.015) base = mix(vec3(0.01), mix(vec3(0.7), base, smoothstep(0.9, 1.3, e)), smoothstep(0.3, 0.45, e));
          vec3 L = normalize(vec3(uSunDir.x, 0.8, uSunDir.z)), H = normalize(L + V);
          gl_FragColor = vec4(base * (uSunCol * 0.42 * max(dot(n, L) * 0.7 + 0.3, 0.0) + uSkyCol * (0.7 + 0.4 * n.y)) + uSunCol * 0.20 * pow(max(dot(n, H), 0.0), 24.0), 1.0);
        }`,
    }))
    mesh.frustumCulled = false
    return mesh
  }
}
