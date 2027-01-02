import * as THREE from 'three'
import type { Person } from './people'

const NODES = 8
const FACE = 0.08 // half-width kept clear of hair

export type Skull = { at: number[]; rows: number; cols: number; r: number[] }
export type Ball = { c: THREE.Vector3; r: number }

/** Short hair, always wet from the sea: every strand is simulated with gravity, wind and collisions, then drawn as fine ribbons. */
export class Hair {
  readonly mesh: THREE.Mesh
  wet = 1
  under = 0 // 1 when his head is under water
  private n: number
  private p: Float32Array // node positions, world space
  private prev: Float32Array
  private seg: Float32Array
  private tex: THREE.DataTexture
  private rootWorld = new THREE.Vector3()
  private dir = new THREE.Vector3()
  private ready = false
  private heart: THREE.Vector3 // middle of the skull, from the head joint
  private still = new THREE.Vector3()
  private lastRoot: Float32Array
  private lastH = 0.012
  private roots: THREE.Vector3[]
  private brow: number
  private cropped: boolean
  private puff: number // how far wet hair may stand off his head
  private grow: THREE.Vector3[]
  readonly uniforms: Record<string, THREE.IUniform>

  constructor(roots: number[][], normals: number[][], headRest: THREE.Vector3, eyeY: number, private skull: Skull, uniforms: Record<string, THREE.IUniform>, style: Person['hair'], cards = 10) {
    this.heart = new THREE.Vector3(...(skull.at as [number, number, number])).sub(headRest)
    if (cards < 10) {
      // Phones simulate half the strands and draw twice as many locks on each.
      roots = roots.filter((_, i) => i % 2)
      normals = normals.filter((_, i) => i % 2)
      cards *= 2
    }
    const cropped = this.cropped = style.top < 0.03
    const sub = cropped ? 4 : 11
    cards = Math.round(cards * (cropped ? 4 : 1.7)) // finer locks, and more of them
    this.puff = 0.005 + 0.003 * style.curl
    this.n = roots.length
    this.brow = eyeY - headRest.y + 0.05
    this.p = new Float32Array(this.n * NODES * 4)
    this.prev = new Float32Array(this.n * NODES * 4)
    this.seg = new Float32Array(this.n)
    this.lastRoot = new Float32Array(this.n * 3)
    this.roots = roots.map((r) => new THREE.Vector3(...(r as [number, number, number])).sub(headRest))
    // Pushed back off his face by the sea: back over the top, back and down at the sides.
    this.grow = normals.map((nn, i) => {
      const n = new THREE.Vector3(...(nn as [number, number, number]))
      const r = roots[i]
      const top = THREE.MathUtils.smoothstep(r[1], eyeY + 0.03, eyeY + 0.10)
      const side = THREE.MathUtils.clamp((r[0] - 0.012) / 0.06, -1, 1)
      const d = new THREE.Vector3(side * 0.1 * top + (rand(i * 3) - 0.5) * (0.4 + style.curl * 0.12 + style.coil), -0.75 * (1 - top) + style.coil * 0.4, (-0.55 - 0.6 * top) * style.back)
      return d.addScaledVector(n, -d.dot(n)).normalize().addScaledVector(n, style.lift + 0.2 * top).normalize()
    })
    for (let i = 0; i < this.n; i++) {
      const h = roots[i][1] - eyeY
      // Clipped short at the sides and nape, longer on top.
      const len = THREE.MathUtils.lerp(style.side, style.top, THREE.MathUtils.smoothstep(h, -0.02, 0.1)) * (0.8 + 0.4 * rand(i))
      this.seg[i] = len / (NODES - 1)
    }
    this.tex = new THREE.DataTexture(this.p, NODES, this.n, THREE.RGBAFormat, THREE.FloatType)
    this.tex.needsUpdate = true

    // Each drawn lock blends three neighbouring simulated strands, so hair fills the space between them.
    const near = this.roots.map((r, i) => {
      return this.roots
        .map((q, j) => ({ j, d: q.distanceToSquared(r) }))
        .filter(({ j }) => j !== i)
        .sort((x, y) => x.d - y.d)
        .slice(0, 5)
        .map(({ j }) => j)
    })
    const locks = this.n * cards
    const geo = new THREE.InstancedBufferGeometry()
    const pos: number[] = []
    const idx: number[] = []
    for (let j = 0; j <= sub; j++) pos.push(-1, j / sub, 0, 1, j / sub, 0)
    for (let j = 0; j < sub; j++) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2)
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setIndex(idx)
    geo.instanceCount = locks
    const seed = new Float32Array(locks * 4)
    const guide = new Float32Array(locks * 3)
    const share = new Float32Array(locks * 3)
    const long = new Float32Array(locks)
    for (let i = 0; i < locks; i++) {
      const g = i % this.n
      const u = Math.random() * 0.5
      long[i] = Math.min(1, (this.seg[g] * (NODES - 1)) / 0.065)
      const v = Math.random() * 0.5
      guide.set([g, near[g][Math.floor(Math.random() * 3)] ?? g, near[g][2 + Math.floor(Math.random() * 3)] ?? g], i * 3)
      share.set([1 - u - v, u, v], i * 3)
      // Fine short hairs soften the hairline.
      const edge = THREE.MathUtils.smoothstep(roots[g][2] - headRest.z, 0.075, 0.1)
      seed.set([Math.random(), Math.random(), Math.random(), edge * Math.random()], i * 4)
    }
    geo.setAttribute('aGuide', new THREE.InstancedBufferAttribute(guide, 3))
    geo.setAttribute('aShare', new THREE.InstancedBufferAttribute(share, 3))
    geo.setAttribute('aLong', new THREE.InstancedBufferAttribute(long, 1))
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4))

    this.uniforms = { ...uniforms, uNodes: { value: this.tex }, uStrands: { value: strandTexture() }, uWet: { value: 0 }, uHead: { value: new THREE.Vector3() }, uFine: { value: this.fine = cropped ? 0.34 : 0.68 }, uCurl: { value: style.curl }, uCoil: { value: style.coil }, uRoot: { value: style.root }, uTip: { value: style.tip }, uSun: { value: style.sun } }
    const vertexShader = /* glsl */ `
      uniform highp sampler2D uNodes;
      uniform vec3 uHead;
      uniform float uWet; uniform float uFine; uniform float uCurl; uniform float uCoil;
      attribute vec4 aSeed; attribute float aLong; attribute vec3 aGuide; attribute vec3 aShare;
      varying vec3 vT; varying vec3 vP; varying vec2 vUv; varying vec3 vSeed; varying vec3 vOut;
      void strand(float row, float t, float w, inout vec3 p, inout vec3 T) {
        float f = t * ${(NODES - 1).toFixed(1)}; float i = min(floor(f), ${(NODES - 2).toFixed(1)}); f -= i;
        int r = int(row + 0.5), k = int(i);
        vec3 a = texelFetch(uNodes, ivec2(max(k - 1, 0), r), 0).xyz, b = texelFetch(uNodes, ivec2(k, r), 0).xyz;
        vec3 c = texelFetch(uNodes, ivec2(k + 1, r), 0).xyz, d = texelFetch(uNodes, ivec2(min(k + 2, ${NODES - 1}), r), 0).xyz;
        vec3 m1 = c - a, m2 = 2.0 * a - 5.0 * b + 4.0 * c - d, m3 = 3.0 * (b - c) + d - a;
        p += w * (b + 0.5 * f * (m1 + f * (m2 + f * m3)));
        T += w * (m1 + f * (2.0 * m2 + f * 3.0 * m3));
      }
      void main() {
        float t = position.y * (1.0 - 0.45 * aSeed.w);
        // Tips gather into locks, tighter when wet.
        vec3 w = mix(aShare, vec3(1.0, 0.0, 0.0), smoothstep(0.1, 1.0, t) * mix(0.55, 0.92, uWet) * aLong * aLong);
        vec3 p = vec3(0.0), T = vec3(0.0);
        strand(aGuide.x, t, w.x, p, T); strand(aGuide.y, t, w.y, p, T); strand(aGuide.z, t, w.z, p, T);
        T = normalize(T + 1e-5);
        vec3 outw = normalize(p - uHead), V = normalize(cameraPosition - p);
        vec3 side = normalize(cross(T, mix(outw, V, 0.45) + 1e-4)), nn = cross(side, T);
        // Loose salt-water waves, and a few strays.
        float stray = smoothstep(0.93, 1.0, aSeed.z) * (1.0 - uWet), curl = (1.0 - 0.65 * uWet) * aLong * aLong * uCurl;
        float ph = aGuide.x * 0.37 + aSeed.x * 1.3;
        float wave = sin(t * 11.0 + ph) * 0.0085 * smoothstep(0.12, 0.7, t) * curl + sin(t * 27.0 + ph * 5.0) * 0.0018 * t * curl;
        float spread = (0.003 + 0.009 * t + stray * 0.022 * t) * (1.0 - 0.6 * uWet) * mix(0.45, 1.0, aLong);
        p += side * ((aSeed.x - 0.5) * 2.0 * spread + wave) + nn * ((aSeed.y - 0.35) * 1.7 * spread + cos(t * 10.0 + ph) * 0.006 * t * curl);
        p += (side * sin(t * 30.0 + ph * 9.0) + nn * cos(t * 30.0 + ph * 9.0)) * 0.0032 * uCoil * smoothstep(0.0, 0.3, t); // springs
        float taper = mix(0.35 + 0.5 * step(aSeed.w, 0.02), 1.0, smoothstep(0.0, 0.10, t)) * (1.0 - 0.6 * smoothstep(0.45, 1.0, position.y));
        p += side * position.x * uFine * mix(0.0085, 0.004, max(stray, aSeed.w)) * mix(0.6, 1.0, aLong) * taper * (1.0 - 0.35 * uWet);
        vT = T; vP = p; vUv = vec2((position.x * 0.5 + 0.5) * 0.25 + floor(aSeed.z * 3.99) * 0.25, position.y * mix(0.7 + 0.5 * aSeed.y, 1.0, aLong));
        vSeed = vec3(aSeed.xy, t); vOut = normalize(outw + nn * 0.35 + side * position.x * 0.35);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide,
        alphaToCoverage: true,
        uniforms: this.uniforms,
        vertexShader,
        fragmentShader: /* glsl */ `
          uniform sampler2D uStrands; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uGroundCol; uniform float uWet; uniform float uFine; uniform vec3 uHead; uniform vec3 uRoot; uniform vec3 uTip; uniform vec3 uSun; uniform float uCoil;
          varying vec3 vT; varying vec3 vP; varying vec2 vUv; varying vec3 vSeed; varying vec3 vOut;
          void main() {
            vec4 s = texture2D(uStrands, vUv);
            float a = s.a * smoothstep(1.0, 0.72, vUv.y + (s.g - 0.5) * 0.45);
            // From further off the gaps close up, so it stays a full head of hair.
            float far = smoothstep(0.02, 0.07, fwidth(vUv.x));
            a = clamp((a - mix(0.40, 0.2, far)) / max(fwidth(a), 0.12) + 0.5, 0.0, 1.0);
            if (a < 0.08) discard;
            float id = s.g - 0.5, t = vSeed.z;
            vec3 T = normalize(vT + vOut * id * 0.25), V = normalize(cameraPosition - vP), L = uSunDir;
            // Brown at the root, bleached by salt and sun towards the tips, no two strands alike.
            float tip = smoothstep(0.12, 0.95, t + (vSeed.x - 0.5) * 0.18 + id * 0.35);
            vec3 base = mix(uRoot, uTip, tip);
            base = mix(base, uSun, smoothstep(0.62, 1.1, vSeed.x * 0.45 + 0.28 + id) * tip * 0.7);
            // Soaked, it goes nearly black, and every clump carries a bright wet line.
            base *= mix(0.72 + 0.5 * s.r, 0.14 + 0.2 * s.r, uWet * (1.0 - 0.5 * uCoil));
            // Locks underneath sit in the shade of the ones on top.
            float layer = mix(0.58, 1.0, smoothstep(0.05, 0.7, vSeed.y)) * mix(0.62, 1.0, smoothstep(0.0, 0.25, t));
            float under = smoothstep(-0.75, 0.25, vOut.y + 0.35);
            float tl = dot(T, L);
            float dif = sqrt(max(0.0, 1.0 - tl * tl)) * clamp(dot(vOut, L) * 0.65 + 0.38, 0.0, 1.0);
            vec3 H = normalize(L + V);
            float h1 = dot(T, H) + 0.10 + id * 0.16 + (vSeed.x - 0.5) * 0.5 * uWet, h2 = dot(T, H) - 0.13 + id * 0.26, lit = clamp(dot(vOut, L) * 0.8 + 0.4, 0.0, 1.0);
            float s1 = pow(sqrt(max(0.0, 1.0 - h1 * h1)), mix(70.0, 220.0, uWet)), s2 = pow(sqrt(max(0.0, 1.0 - h2 * h2)), 16.0);
            float back = pow(max(dot(-V, L), 0.0), 4.0) * (1.0 - 0.6 * layer * 0.5);
            vec3 col = base * (uSunCol * dif * 0.46 * layer + mix(uGroundCol, uSkyCol, vOut.y * 0.5 + 0.5) * 0.8 * layer * (0.45 + 0.55 * under) + vec3(0.40, 0.36, 0.31) * max(vOut.z * 0.7 + 0.3, 0.0) * layer);
            col += min(uSunCol * lit * layer * smoothstep(0.2, 0.68, uFine) * (s1 * mix(0.022, 0.12, uWet) * mix(0.4 + 1.2 * s.r, 1.5 * s.r * s.r * s.r * pow(max(dot(vOut, H), 0.0), 2.0), uWet) + s2 * base * 0.4), vec3(0.2)) * smoothstep(0.09, 0.02, fwidth(vUv.x));
            float sheen = pow(1.0 - abs(dot(normalize(cross(T, cross(V, T)) + 1e-4), vOut)), 5.0);
            col += uSkyCol * uWet * layer * (0.02 + 0.20 * sheen) * smoothstep(0.55, 1.0, s.r) * (0.35 + 0.65 * clamp(vOut.y + 0.4, 0.0, 1.0)) * 0.55;
            col += uSunCol * base * back * 0.30; // sun glowing through from behind
            gl_FragColor = vec4(min(col, vec3(0.7)), a);
          }`,
      }),
    )
    this.mesh.castShadow = true
    // A shadow this soft needs only some of the strands.
    this.mesh.onBeforeShadow = () => void (geo.instanceCount = locks >> 2)
    this.mesh.onAfterShadow = () => void (geo.instanceCount = Math.round(locks * this.share))
    this.mesh.customDepthMaterial = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader: 'uniform sampler2D uStrands; varying vec2 vUv; void main() { if (texture2D(uStrands, vUv).a < 0.4 || vUv.y > 0.9) discard; gl_FragColor = vec4(1.0); }',
    })
    this.mesh.frustumCulled = false
  }

  private share = 1
  private fine: number
  /** From far off a few thicker strands look the same as all of them, and cost much less. */
  seenFrom(metres: number) {
    this.share = THREE.MathUtils.lerp(1, 0.3, THREE.MathUtils.smoothstep(metres, 2.5, 8))
    this.uniforms.uFine.value = this.fine / Math.sqrt(this.share)
  }

  /** How far the scalp is from the middle of the skull, in a direction given in head space. */
  private scalp(x: number, y: number, z: number, d: number) {
    const { rows, cols, r } = this.skull
    const v = (Math.acos(Math.max(-1, Math.min(1, y / d))) / Math.PI) * (rows - 1)
    const u = ((Math.atan2(x, z) / (Math.PI * 2) + 1) % 1) * cols
    const v0 = Math.min(rows - 2, v | 0)
    const u0 = (u | 0) % cols
    const u1 = (u0 + 1) % cols
    const fu = u - (u | 0)
    const fv = v - v0
    const a = r[v0 * cols + u0] * (1 - fu) + r[v0 * cols + u1] * fu
    const b = r[(v0 + 1) * cols + u0] * (1 - fu) + r[(v0 + 1) * cols + u1] * fu
    return a * (1 - fv) + b * fv
  }

  /** head: matrix taking head-bone space to world. */
  update(dt: number, head: THREE.Matrix4, balls: Ball[], wind: THREE.Vector3, time: number) {
    const { p, prev, n } = this
    this.uniforms.uWet.value = this.wet
    ;(this.uniforms.uHead.value as THREE.Vector3).setFromMatrixPosition(head).add(this.dir.set(0, 0.08, 0))
    // Put somewhere new, it has to be lying down before anyone sees it.
    const at = this.rootWorld.copy(this.roots[0]).applyMatrix4(head)
    if (Math.abs(p[0] - at.x) + Math.abs(p[2] - at.z) > 0.25 + 14 * dt) this.ready = false
    if (!this.ready) wind = this.still // the jump itself is not a gale
    const steps = this.ready ? Math.min(6, Math.max(1, Math.ceil(dt / 0.011))) : 120
    const h = this.ready ? Math.min(dt, 0.066) / steps : 0.012
    if (!this.ready) this.lastH = h
    const damp = Math.exp(-h * (3.2 + this.wet * 3 + this.under * 5))
    const drag = 1.7 * (1 - 0.65 * this.wet * (1 - this.under))
    const weight = -9.8 * (1 - 0.92 * this.under) // it floats when he is under
    const carry = damp * Math.min(h / this.lastH, 3) // keep speed right when the frame time changes, within reason
    this.lastH = h
    const from = this.lastRoot
    const e = head.elements // columns: his left, up, forward
    for (let i = 0; i < n; i++) {
      const root = this.rootWorld.copy(this.roots[i]).applyMatrix4(head)
      const g = this.dir.copy(this.grow[i]).transformDirection(head)
      const seg = this.seg[i]
      const o = i * NODES * 4
      if (!this.ready) {
        for (let j = 0; j < NODES; j++) {
          for (let k = 0; k < 3; k++) p[o + j * 4 + k] = prev[o + j * 4 + k] = root.getComponent(k) + (j ? g.getComponent(k) * seg * 0.6 - (k === 1 ? seg * (j - 0.6) : 0) : 0) // lying down already
        }
        root.toArray(from, i * 3)
      }
      if (this.cropped) {
        // Clipped hair stands where it grows.
        for (let j = 0; j < NODES; j++) for (let k = 0; k < 3; k++) p[o + j * 4 + k] = root.getComponent(k) + g.getComponent(k) * seg * (j - 0.5)
        continue
      }
      // After a dropped frame, carry the hair along with the head instead of whipping it.
      const skip = dt > 0.066 ? 1 - 0.066 / dt : 0
      if (skip) for (let k = 0; k < 3; k++) {
        const jump = (root.getComponent(k) - from[i * 3 + k]) * skip
        from[i * 3 + k] += jump
        for (let j = 0; j < NODES; j++) {
          p[o + j * 4 + k] += jump
          prev[o + j * 4 + k] += jump
        }
      }
      // Soaked strands are stuck to the head and mostly go where it goes.
      const stick = this.ready ? (0.7 * this.wet * (1 - this.under)) / steps : 0
      const mx = (root.x - from[i * 3]) * stick
      const my = (root.y - from[i * 3 + 1]) * stick
      const mz = (root.z - from[i * 3 + 2]) * stick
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
          p[a] += mx
          p[a + 1] += my
          p[a + 2] += mz
          prev[a] += mx
          prev[a + 1] += my
          prev[a + 2] += mz
          for (let k = 0; k < 3; k++) {
            const cur = p[a + k]
            const w = wind.getComponent(k) * gust * drag * (0.35 + loose)
            // Air resistance pulls the strand towards the speed of the wind.
            p[a + k] = cur + (cur - prev[a + k]) * carry + (w + (k === 1 ? weight : 0)) * h * h
            prev[a + k] = cur
          }
          // Roots stand up from the scalp; the hold fades quickly down the strand.
          const hold = j === 1 ? 0.5 : j === 2 ? 0.26 : j === 3 ? 0.12 : j === 4 ? 0.04 : 0
          if (hold) for (let k = 0; k < 3; k++) p[a + k] += (p[q + k] + g.getComponent(k) * seg - p[a + k]) * hold
          for (const b of balls) {
            const dx = p[a] - b.c.x
            const dy = p[a + 1] - b.c.y
            const dz = p[a + 2] - b.c.z
            const d2 = dx * dx + dy * dy + dz * dz
            const r = b.r + 0.0005 + (i % 7) * 0.0010 + this.under * j * 0.002
            if (d2 < r * r) {
              const f = r / Math.sqrt(d2 + 1e-9)
              p[a] = b.c.x + dx * f
              p[a + 1] = b.c.y + dy * f
              p[a + 2] = b.c.z + dz * f
            }
          }
          // The scalp itself. Wet hair also clings to it, the tips a little less.
          {
            const wx = p[a] - e[12]
            const wy = p[a + 1] - e[13]
            const wz = p[a + 2] - e[14]
            const hx = wx * e[0] + wy * e[1] + wz * e[2] - this.heart.x
            const hy = wx * e[4] + wy * e[5] + wz * e[6] - this.heart.y
            const hz = wx * e[8] + wy * e[9] + wz * e[10] - this.heart.z
            const d = Math.sqrt(hx * hx + hy * hy + hz * hz) + 1e-9
            const skin = this.scalp(hx, hy, hz, d)
            const least = skin + 0.0022 + (i % 7) * 0.0009 + this.under * j * 0.002
            const most = skin + 0.0045 + this.puff * loose
            const to = hy < -0.09 ? d : d < least ? least : d > most && !this.under ? d + (most - d) * 0.5 : d
            if (to !== d) for (let k = 0; k < 3; k++) {
              const move = (e[k] * hx + e[4 + k] * hy + e[8 + k] * hz) * (to / d - 1)
              p[a + k] += move
              if (to < d) prev[a + k] += move
            }
          }
          // Strands part around the face, however hard he stops.
          const ox = p[a] - e[12]
          const oy = p[a + 1] - e[13]
          const oz = p[a + 2] - e[14]
          const ahead = ox * e[8] + oy * e[9] + oz * e[10]
          const above = ox * e[4] + oy * e[5] + oz * e[6]
          if (ahead > 0.035 && above > -0.16 && above < this.brow) {
            const across = ox * e[0] + oy * e[1] + oz * e[2]
            const part = this.roots[i].x < 0.012 ? -1 : 1
            const gap = Math.min(FACE, Math.abs(this.roots[i].x) + 0.009 * j) - across * part
            const firm = Math.min(1, (ahead - 0.035) / 0.025) * 0.5
            if (gap > 0) for (let k = 0; k < 3; k++) {
              const move = e[k] * part * gap * firm
              p[a + k] += move
              prev[a + k] += move
            }
          }
          // A strand resists kinking: each piece leans towards the line of the one before.
          // Past a right angle it pushes back hard, so locks can never knot.
          if (j > 1) {
            const b = q - 4
            const along = (p[a] - p[q]) * (p[q] - p[b]) + (p[a + 1] - p[q + 1]) * (p[q + 1] - p[b + 1]) + (p[a + 2] - p[q + 2]) * (p[q + 2] - p[b + 2])
            const fold = Math.min(1, Math.max(0, 0.55 - along / (seg * seg)))
            const stiff = (j > 2 ? 0.018 : 0) + 0.45 * fold
            for (let k = 0; k < 3; k++) {
              const move = (2 * p[q + k] - p[b + k] - p[a + k]) * stiff
              p[a + k] += move
              prev[a + k] += move * 0.9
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
  const W = 512
  const H = 256
  const data = new Uint8Array(W * H * 4)
  for (let tuft = 0; tuft < 4; tuft++) {
    for (let s = 0; s < 46; s++) {
      // Denser in the middle, wispy at the sides.
      const c0 = (rand(tuft * 31 + s) + rand(tuft * 57 + s * 3) - 1) * 54
      const bright = 70 + rand(s * 7 + tuft) * 185
      const id = rand(s * 13 + tuft * 5) * 255
      const end = 0.5 + rand(s + tuft * 17) * 0.5
      const bend = (rand(s * 3 + tuft) - 0.5) * 26
      const sway = rand(s * 11 + tuft) * 6
      const wid = 0.55 + rand(s * 5 + tuft) * 0.75
      for (let y = 0; y < H; y++) {
        const t = y / H
        const cx = tuft * 128 + 64 + THREE.MathUtils.clamp(c0 + bend * t * t + Math.sin(t * 7 + sway) * 2.5, -60, 60)
        const w = wid * (t < end ? 1 : Math.max(0, 1 - (t - end) * 5))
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
  // Give the gaps a nearby strand's colour, so edges stay clean when it is drawn small.
  for (let y = 0; y < H; y++) for (let x = 1; x < W; x++) {
    const i = (y * W + x) * 4
    if (!data[i + 3]) data.copyWithin(i, i - 4, i - 2)
  }
  const t = new THREE.DataTexture(data, W, H)
  t.generateMipmaps = true
  t.minFilter = THREE.LinearMipmapLinearFilter
  t.magFilter = THREE.LinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}
