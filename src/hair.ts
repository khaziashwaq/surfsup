import * as THREE from 'three'

const NODES = 11
const FACE = 0.072 // half-width kept clear of hair
const CARDS = 6 // ribbons drawn around each simulated strand

export type Ball = { c: THREE.Vector3; r: number }

/** Long hair: every strand is simulated with gravity, wind and collisions, then drawn as fine ribbons. */
export class Hair {
  readonly mesh: THREE.Mesh
  wet = 0
  private n: number
  private p: Float32Array // node positions, world space
  private prev: Float32Array
  private seg: Float32Array
  private tex: THREE.DataTexture
  private rootWorld = new THREE.Vector3()
  private dir = new THREE.Vector3()
  private ready = false
  private lastRoot: Float32Array
  private lastH = 0.012
  private roots: THREE.Vector3[]
  private brow: number
  private grow: THREE.Vector3[]
  readonly uniforms: Record<string, THREE.IUniform>

  constructor(roots: number[][], normals: number[][], headRest: THREE.Vector3, eyeY: number, uniforms: Record<string, THREE.IUniform>) {
    this.n = roots.length
    this.brow = eyeY - headRest.y + 0.05
    this.p = new Float32Array(this.n * NODES * 4)
    this.prev = new Float32Array(this.n * NODES * 4)
    this.seg = new Float32Array(this.n)
    this.lastRoot = new Float32Array(this.n * 3)
    this.roots = roots.map((r) => new THREE.Vector3(...(r as [number, number, number])).sub(headRest))
    // Centre parting, slightly off to one side: hair leaves the scalp sideways and back.
    this.grow = normals.map((nn, i) => {
      const n = new THREE.Vector3(...(nn as [number, number, number]))
      const r = roots[i]
      const side = Math.sign(r[0] - 0.012) || 1
      const top = THREE.MathUtils.smoothstep(r[1], eyeY + 0.05, eyeY + 0.12)
      const d = new THREE.Vector3(side * (0.25 + 0.75 * top), -0.55 + 0.25 * top, -0.5 - 0.15 * top)
      return d.addScaledVector(n, -d.dot(n) * 0.9).normalize().addScaledVector(n, 0.2 - 0.12 * top).normalize()
    })
    for (let i = 0; i < this.n; i++) {
      const h = roots[i][1] - eyeY
      // Layered: longer from the crown, a touch shorter round the face.
      const front = THREE.MathUtils.smoothstep(roots[i][2] - headRest.z, 0.04, 0.11)
      const len = (0.4 + 0.75 * Math.max(0, h) - 0.07 * front) * (0.86 + 0.24 * rand(i))
      this.seg[i] = len / (NODES - 1)
    }
    this.tex = new THREE.DataTexture(this.p, NODES, this.n, THREE.RGBAFormat, THREE.FloatType)
    this.tex.needsUpdate = true

    const geo = new THREE.InstancedBufferGeometry()
    const pos: number[] = []
    const idx: number[] = []
    const sub = (NODES - 1) * 2
    for (let j = 0; j <= sub; j++) pos.push(-1, j / sub, 0, 1, j / sub, 0)
    for (let j = 0; j < sub; j++) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2)
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setIndex(idx)
    geo.instanceCount = this.n * CARDS
    const seed = new Float32Array(this.n * CARDS * 4)
    for (let i = 0; i < seed.length; i++) seed[i] = Math.random()
    for (let i = 0; i < this.n * CARDS; i++) seed[i * 4] = i % this.n
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4))

    this.uniforms = { ...uniforms, uNodes: { value: this.tex }, uStrands: { value: strandTexture() }, uWet: { value: 0 }, uHead: { value: new THREE.Vector3() } }
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        alphaToCoverage: true,
        uniforms: this.uniforms,
        vertexShader: /* glsl */ `
          uniform highp sampler2D uNodes;
          uniform vec3 uHead;
          uniform float uWet;
          attribute vec4 aSeed;
          varying vec3 vT; varying vec3 vP; varying vec2 vUv; varying float vS; varying vec3 vOut;
          vec3 node(float t) {
            float f = t * ${(NODES - 1).toFixed(1)}; float i = min(floor(f), ${(NODES - 2).toFixed(1)}); f -= i;
            int r = int(aSeed.x + 0.5);
            vec3 a = texelFetch(uNodes, ivec2(max(int(i) - 1, 0), r), 0).xyz, b = texelFetch(uNodes, ivec2(int(i), r), 0).xyz;
            vec3 c = texelFetch(uNodes, ivec2(int(i) + 1, r), 0).xyz, d = texelFetch(uNodes, ivec2(min(int(i) + 2, ${NODES - 1}), r), 0).xyz;
            return b + 0.5 * f * (c - a + f * (2.0 * a - 5.0 * b + 4.0 * c - d + f * (3.0 * (b - c) + d - a)));
          }
          void main() {
            float t = position.y;
            vec3 p = node(t), T = normalize(node(min(t + 0.03, 1.0)) - node(max(t - 0.03, 0.0)) + 1e-5);
            vec3 outw = normalize(p - uHead);
            vec3 V = normalize(cameraPosition - p);
            vec3 side = normalize(cross(T, mix(outw, V, 0.55)));
            vec3 nn = cross(side, T);
            // Loose salt-water waves, and each ribbon sits slightly apart from its strand.
            float ph = aSeed.y * 6.28;
            float wave = sin(t * (9.0 + aSeed.z * 2.5) + aSeed.x * 0.9 + ph * 0.12) * 0.0095 * smoothstep(0.1, 0.6, t) * (1.0 - 0.6 * uWet);
            float spread = (0.005 + 0.013 * t) * (1.0 - 0.55 * uWet);
            p += side * ((aSeed.y - 0.5) * 2.0 * spread + wave) + nn * ((aSeed.z - 0.5) * 1.6 * spread + wave * 0.6);
            float w = 0.0062 * (0.75 + 0.5 * aSeed.w) * (1.0 - 0.5 * t);
            p += side * position.x * w;
            vT = T; vP = p; vUv = vec2((position.x * 0.5 + 0.5) * 0.25 + floor(aSeed.w * 4.0) * 0.25, t); vS = aSeed.y; vOut = normalize(outw + nn * 0.4);
            gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uStrands; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uGroundCol; uniform float uWet;
          varying vec3 vT; varying vec3 vP; varying vec2 vUv; varying float vS; varying vec3 vOut;
          void main() {
            vec4 s = texture2D(uStrands, vUv);
            float a = s.a * smoothstep(1.0, 0.8, vUv.y + (s.g - 0.5) * 0.3);
            a = clamp((a - 0.42) / max(fwidth(a), 0.08) + 0.5, 0.0, 1.0);
            if (a < 0.05) discard;
            vec3 T = normalize(vT + (s.g - 0.5) * 0.12), V = normalize(cameraPosition - vP), L = uSunDir;
            // Brown at the root, bleached by the sun towards the tips.
            float tip = smoothstep(0.05, 0.85, vUv.y + (vS - 0.5) * 0.5);
            vec3 base = mix(vec3(0.10, 0.058, 0.032), vec3(0.46, 0.31, 0.165), tip) * (0.55 + 0.9 * s.r);
            base = mix(base, vec3(0.60, 0.44, 0.25), step(0.82, vS) * tip * 0.6);
            base *= mix(1.0, 0.42, uWet);
            float tl = dot(T, L), tv = dot(T, V);
            float dif = sqrt(max(0.0, 1.0 - tl * tl));
            float face = clamp(dot(vOut, L) * 0.6 + 0.45, 0.0, 1.0);
            vec3 H = normalize(L + V);
            float h1 = dot(T, H) + 0.09 + (s.g - 0.5) * 0.2, h2 = dot(T, H) - 0.12 + (s.g - 0.5) * 0.3;
            float s1 = pow(sqrt(max(0.0, 1.0 - h1 * h1)), mix(90.0, 160.0, uWet)), s2 = pow(sqrt(max(0.0, 1.0 - h2 * h2)), 22.0);
            float back = pow(max(dot(-V, L), 0.0), 5.0);
            float ao = mix(0.5, 1.0, smoothstep(0.0, 0.35, vUv.y)) ;
            vec3 col = base * (uSunCol * dif * face * 0.42 + mix(uGroundCol, uSkyCol, vOut.y * 0.5 + 0.5) * 0.9 + vec3(0.42, 0.38, 0.33) * max(vOut.z * 0.7 + 0.3, 0.0));
            col += uSunCol * face * (s1 * mix(0.055, 0.16, uWet) + s2 * base * 0.45);
            col += uSunCol * base * back * 0.22; // sun glowing through from behind
            gl_FragColor = vec4(col * ao, a);
          }`,
      }),
    )
    this.mesh.frustumCulled = false
  }

  /** head: matrix taking head-bone space to world. */
  update(dt: number, head: THREE.Matrix4, balls: Ball[], wind: THREE.Vector3, time: number) {
    const { p, prev, n } = this
    this.uniforms.uWet.value = this.wet
    ;(this.uniforms.uHead.value as THREE.Vector3).setFromMatrixPosition(head).add(this.dir.set(0, 0.08, 0))
    const steps = this.ready ? Math.min(6, Math.max(1, Math.ceil(dt / 0.011))) : 40
    const h = this.ready ? Math.min(dt, 0.066) / steps : 0.012
    const damp = Math.exp(-h * (3.2 + this.wet * 3))
    const drag = 1.7 * (1 - 0.65 * this.wet)
    const carry = damp * (h / this.lastH) // keep speed right when the frame time changes
    this.lastH = h
    const from = this.lastRoot
    const e = head.elements // columns: his left, up, forward
    for (let i = 0; i < n; i++) {
      const root = this.rootWorld.copy(this.roots[i]).applyMatrix4(head)
      const g = this.dir.copy(this.grow[i]).transformDirection(head)
      const seg = this.seg[i]
      const o = i * NODES * 4
      if (!this.ready || Math.abs(p[o] - root.x) + Math.abs(p[o + 2] - root.z) > 1.5) {
        for (let j = 0; j < NODES; j++) {
          for (let k = 0; k < 3; k++) p[o + j * 4 + k] = prev[o + j * 4 + k] = root.getComponent(k) + g.getComponent(k) * seg * j - (k === 1 ? 0.004 * j * j : 0)
        }
        root.toArray(from, i * 3)
      }
      for (let s = 0; s < steps; s++) {
        const gust = 0.7 + 0.45 * Math.sin(time * 1.9 + this.roots[i].x * 9) + 0.25 * Math.sin(time * 5.3 + this.roots[i].x * 30 + this.roots[i].y * 20)
        const f0 = (s + 1) / steps // move the root smoothly through the frame
        p[o] = from[i * 3] + (root.x - from[i * 3]) * f0
        p[o + 1] = from[i * 3 + 1] + (root.y - from[i * 3 + 1]) * f0
        p[o + 2] = from[i * 3 + 2] + (root.z - from[i * 3 + 2]) * f0
        for (let j = 1; j < NODES; j++) {
          const a = o + j * 4
          const q = a - 4
          const loose = j / NODES
          for (let k = 0; k < 3; k++) {
            const cur = p[a + k]
            const w = wind.getComponent(k) * gust * drag * (0.35 + loose)
            // Air resistance pulls the strand towards the speed of the wind.
            p[a + k] = cur + (cur - prev[a + k]) * carry + (w + (k === 1 ? -9.8 : 0)) * h * h
            prev[a + k] = cur
          }
          // Roots stand up from the scalp; the hold fades quickly down the strand.
          const hold = j === 1 ? 0.55 : j === 2 ? 0.16 : j === 3 ? 0.04 : 0
          if (hold) for (let k = 0; k < 3; k++) p[a + k] += (p[q + k] + g.getComponent(k) * seg - p[a + k]) * hold
          for (const b of balls) {
            const dx = p[a] - b.c.x
            const dy = p[a + 1] - b.c.y
            const dz = p[a + 2] - b.c.z
            const d2 = dx * dx + dy * dy + dz * dz
            const r = b.r + 0.004 + (i % 7) * 0.0018
            if (d2 < r * r) {
              const f = r / Math.sqrt(d2 + 1e-9)
              p[a] = b.c.x + dx * f
              p[a + 1] = b.c.y + dy * f
              p[a + 2] = b.c.z + dz * f
            }
          }
          // Strands part around the face, however hard he stops.
          const ox = p[a] - e[12]
          const oy = p[a + 1] - e[13]
          const oz = p[a + 2] - e[14]
          const ahead = ox * e[8] + oy * e[9] + oz * e[10]
          const above = ox * e[4] + oy * e[5] + oz * e[6]
          if (ahead > 0.045 && above > -0.16 && above < this.brow) {
            const across = ox * e[0] + oy * e[1] + oz * e[2]
            const part = this.roots[i].x < 0.012 ? -1 : 1
            const gap = FACE - across * part
            if (gap > 0) for (let k = 0; k < 3; k++) {
              const move = e[k] * part * gap * 0.35
              p[a + k] += move
              prev[a + k] += move
            }
          }
          const dx = p[a] - p[q]
          const dy = p[a + 1] - p[q + 1]
          const dz = p[a + 2] - p[q + 2]
          const f = seg / Math.sqrt(dx * dx + dy * dy + dz * dz + 1e-9)
          // Keep the strand's length, and feed the pull back up it so it settles instead of buzzing.
          for (let k = 0; k < 3; k++) {
            const to = p[q + k] + (k === 0 ? dx : k === 1 ? dy : dz) * f
            if (j > 1) prev[q + k] += (to - p[a + k]) * 0.9
            p[a + k] = to
          }
        }
      }
      root.toArray(from, i * 3)
    }
    this.ready = true
    this.tex.needsUpdate = true
  }
}

function rand(i: number) {
  const s = Math.sin(i * 91.7 + 3.1) * 43758.5453
  return s - Math.floor(s)
}

/** Four tufts of fine strands. r: brightness, g: random, a: coverage. */
function strandTexture() {
  const W = 256
  const H = 256
  const data = new Uint8Array(W * H * 4)
  for (let tuft = 0; tuft < 4; tuft++) {
    for (let s = 0; s < 17; s++) {
      const x0 = tuft * 64 + 5 + rand(tuft * 31 + s) * 54
      const bright = 90 + rand(s * 7 + tuft) * 165
      const id = rand(s * 13 + tuft * 5) * 255
      const end = 0.55 + rand(s + tuft * 17) * 0.45
      const bend = (rand(s * 3 + tuft) - 0.5) * 14
      const wid = 1.1 + rand(s * 5 + tuft) * 1.3
      for (let y = 0; y < H; y++) {
        const t = y / H
        const cx = THREE.MathUtils.clamp(x0 + bend * t * t, tuft * 64 + 2, tuft * 64 + 61)
        const w = wid * (t < end ? 1 : Math.max(0, 1 - (t - end) * 6))
        for (let x = Math.floor(cx - 4); x <= cx + 4; x++) {
          const c = Math.max(0, Math.min(1, w - Math.abs(x - cx) + 0.5)) * 255
          const i = (y * W + x) * 4
          if (c > data[i + 3]) {
            data[i] = bright
            data[i + 1] = id
            data[i + 3] = c
          }
        }
      }
    }
  }
  const t = new THREE.DataTexture(data, W, H)
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}
