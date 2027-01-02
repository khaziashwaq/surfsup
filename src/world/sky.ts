import * as THREE from 'three'
import { FullQuad } from '../fx/FullQuad'
import { shared } from './light'
import { LOOK, rgb } from './looks'

export type SkyAmount = { cube: number; width: number; steps: number }

/** Where a direction lands on a sky map. Rows crowd towards the horizon, where the far clouds are. */
const mapGLSL = /* glsl */ `
  const float PI = 3.14159265;
  vec2 toMap(vec3 d) { return vec2(atan(d.x, -d.z) / 6.2831853 + 0.5, pow(clamp(asin(clamp(d.y, 0.0, 1.0)) / 1.5707963, 0.0, 1.0), 0.6)); }
  vec3 fromMap(vec2 uv) { float a = (uv.x - 0.5) * 6.2831853, e = pow(uv.y, 1.0 / 0.6) * 1.5707963; return vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e)); }`

/** Sunlight scattered by air, salt haze and ozone, marched through a round Earth's atmosphere. Kilometres. */
const airFragment = /* glsl */ `
  ${mapGLSL}
  varying vec2 vUv; uniform vec3 uSunDir;
  const float GROUND = 6360.0, SPACE = 6420.0;
  const vec3 RAY = vec3(5.802, 13.558, 33.1) * 1e-3, OZONE = vec3(0.650, 1.881, 0.085) * 1e-3;
  const float MIE = 4.4e-3 * ${LOOK.haze.toFixed(2)}, MIE_LOST = 4.9e-3 * ${LOOK.haze.toFixed(2)};
  vec3 air(float h) { return vec3(exp(-h / 8.0), exp(-h / 1.2), max(0.0, 1.0 - abs(h - 25.0) / 15.0)); }
  vec3 lost(vec3 a) { return RAY * a.x + MIE_LOST * a.y + OZONE * a.z; }
  float leave(vec3 p, vec3 d) { float b = dot(p, d), c = dot(p, p) - SPACE * SPACE; return -b + sqrt(max(b * b - c, 0.0)); }
  vec3 sunAt(vec3 p) {
    float len = leave(p, uSunDir), ds = len / 12.0; vec3 depth = vec3(0.0);
    for (int i = 0; i < 12; i++) depth += lost(air(length(p + uSunDir * ds * (float(i) + 0.5)) - GROUND)) * ds;
    return exp(-depth);
  }
  void main() {
    vec3 d = fromMap(vUv), eye = vec3(0.0, GROUND + 0.02, 0.0); float mu = dot(d, uSunDir), len = leave(eye, d);
    float ray = 3.0 / (16.0 * PI) * (1.0 + mu * mu), g = 0.78, mie = 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + mu * mu) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
    vec3 through = vec3(1.0), sum = vec3(0.0); float last = 0.0;
    for (int i = 0; i < 40; i++) {
      float t = len * pow((float(i) + 1.0) / 40.0, 2.0), ds = t - last; vec3 p = eye + d * (last + ds * 0.5); last = t;
      vec3 a = air(length(p) - GROUND), away = lost(a), s = sunAt(p);
      // The last term is light that has already bounced through the air more than once.
      vec3 made = s * (RAY * a.x * ray + MIE * a.y * mie) + (RAY * a.x + MIE * a.y) * mix(s, vec3(0.75, 0.62, 0.42), 0.4) * 0.030;
      vec3 seg = exp(-away * ds);
      sum += through * made * (1.0 - seg) / max(away, vec3(1e-7)); through *= seg;
    }
    gl_FragColor = vec4(sum * 14.0, 1.0);
  }`

/** One slice of a repeating block of cloud-like noise: billows in red, finer curls in green. */
const blockFragment = /* glsl */ `
  varying vec2 vUv; uniform float uSlice;
  vec3 hash3(vec3 p) { p = vec3(dot(p, vec3(127.1, 311.7, 74.7)), dot(p, vec3(269.5, 183.3, 246.1)), dot(p, vec3(113.5, 271.9, 124.6))); return fract(sin(p) * 43758.5453); }
  float cells(vec3 p, float n) {
    p *= n; vec3 c = floor(p), f = p - c; float m = 1.0;
    for (int x = -1; x < 2; x++) for (int y = -1; y < 2; y++) for (int z = -1; z < 2; z++) { vec3 o = vec3(x, y, z), r = o + hash3(mod(c + o, n)) - f; m = min(m, dot(r, r)); }
    return 1.0 - sqrt(m);
  }
  float perlin(vec3 p, float n) {
    p *= n; vec3 c = floor(p), f = p - c, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float r = 0.0;
    for (int i = 0; i < 8; i++) { vec3 o = vec3(i & 1, (i >> 1) & 1, (i >> 2) & 1), w = mix(1.0 - u, u, o); r += w.x * w.y * w.z * dot(hash3(mod(c + o, n)) * 2.0 - 1.0, f - o); }
    return r;
  }
  void main() {
    vec3 p = vec3(vUv, uSlice);
    float soft = clamp(0.5 + 0.62 * (perlin(p, 4.0) + 0.5 * perlin(p, 8.0) + 0.25 * perlin(p, 16.0)), 0.0, 1.0);
    float puffs = cells(p, 4.0) * 0.625 + cells(p, 8.0) * 0.25 + cells(p, 16.0) * 0.125;
    float curls = cells(p, 6.0) * 0.625 + cells(p, 12.0) * 0.25 + cells(p, 24.0) * 0.125;
    gl_FragColor = vec4(clamp((soft - (1.0 - puffs) * 0.55) / (1.0 - (1.0 - puffs) * 0.55), 0.0, 1.0), curls, soft, 1.0);
  }`

/** Marches through the cloud layer. Trade-wind cumulus: flat bottoms, heaped tops, blue between. Metres. */
const cloudFragment = /* glsl */ `
  precision highp sampler3D;
  ${mapGLSL}
  varying vec2 vUv; uniform sampler3D uBlock; uniform sampler2D uAir; uniform float uWhen; uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol;
  const float LOW = 650.0, HIGH = 1900.0, EARTH = 6.36e6;
  float shell(float h, float y) { float b = EARTH * y; return -b + sqrt(b * b + 2.0 * EARTH * h + h * h); }
  float density(vec3 p, float h, bool fine) {
    vec3 q = p + vec3(4.5, 0.0, 3.0) * uWhen; q.xz += h * vec2(260.0, 160.0); // tops lean with the wind
    float field = texture(uBlock, vec3(q.xz / 21000.0, 0.31)).b * 0.76 + texture(uBlock, vec3(q.zx / 8300.0, 0.77)).b * 0.24 + ${LOOK.cover.toFixed(3)};
    float cover = smoothstep(0.48, 0.60, field) * 0.84;
    if (cover < 0.40) return 0.0; // a puff all on its own looks like a stone hung in the sky
    float tall = mix(0.34, 1.0, smoothstep(0.52, 0.66, field));
    float shape = smoothstep(0.0, 0.07, h) * smoothstep(tall, tall * 0.35, h);
    float n = texture(uBlock, q / vec3(4300.0, 3100.0, 4300.0)).r * 0.55 + texture(uBlock, q.zyx / 1900.0 + 0.3).r * 0.30 + texture(uBlock, q.xzy / 980.0).b * 0.15;
    float d = clamp((n * 1.35 * shape - (1.0 - cover)) / max(cover, 0.01), 0.0, 1.0);
    if (d <= 0.0 || !fine) return d;
    float curl = texture(uBlock, (q + vec3(0.0, uWhen * 1.5, 0.0)) / 760.0).g * 0.46 + texture(uBlock, q.zxy / 290.0).g * 0.34 + texture(uBlock, q.yzx / 117.0).g * 0.20;
    curl = mix(1.0 - curl, curl, clamp(h * 5.0, 0.0, 1.0)); // wispy underneath, cauliflower on top
    // Small clouds are being torn apart: ragged and see-through. Big ones hold together.
    float torn = mix(0.88, 0.62, smoothstep(0.42, 0.84, cover));
    return clamp((d - (1.0 - curl) * torn) / (1.0 - torn), 0.0, 1.0) * mix(0.35, 1.0, smoothstep(0.42, 0.72, cover));
  }
  float hg(float mu, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * mu, 1.5)); }
  void main() {
    vec3 d = fromMap(vUv); float a = shell(LOW, d.y), b = min(shell(HIGH, d.y), a + 7000.0), len = b - a;
    vec3 col = vec3(0.0); float through = 1.0, far = 0.0, seen = 0.0;
    if (a < 60000.0) {
      // Long strides through clear air; on touching cloud, one back and then short ones.
      float wide = max(len / 34.0, 25.0), fine = wide * 0.22, ds = wide, t = a + wide * 0.3; int clear = 0;
      float mu = dot(d, uSunDir), phase = (mix(hg(mu, 0.80), hg(mu, -0.25), 0.4) + 0.03);
      float soft = (mix(hg(mu, 0.35), hg(mu, -0.12), 0.5));
      for (int i = 0; i < STEPS && t < b; i++, t += ds) {
        vec3 p = d * t; float alt = length(p + vec3(0.0, EARTH, 0.0)) - EARTH, h = (alt - LOW) / (HIGH - LOW);
        float den = density(p, h, ds < wide);
        if (ds == wide) { if (den > 0.0) { t -= wide; ds = fine; clear = 0; } continue; }
        if (den < 0.003) { if (++clear > 6) ds = wide; continue; }
        clear = 0;
        float shade = 0.0, s = 45.0;
        for (int k = 0; k < 5; k++, s *= 1.9) { vec3 q = p + uSunDir * s; shade += density(q, h + uSunDir.y * s / (HIGH - LOW), k < 2) * s * 0.9; }
        float od = den * 0.045 * ds, sun = shade * 0.045;
        // Light goes on bouncing long after the straight beam has gone, which is why thick cloud is still bright.
        vec3 lit = uSunCol * ${LOOK.above.toFixed(2)} * PI * (phase * exp(-sun) + soft * 0.55 * exp(-sun * 0.26) + 0.075 * exp(-sun * 0.07)) * (1.0 - 0.7 * exp(-den * 7.0 - 0.4) * step(mu, 0.6));
        lit += uSkyCol * mix(vec3(0.42, 0.44, 0.46), vec3(0.95, 1.0, 1.08), smoothstep(0.0, 0.8, h)) * (0.65 + 0.35 * h);
        float take = 1.0 - exp(-od); col += through * take * lit; far += through * take * t; seen += through * take; through *= 1.0 - take;
        if (through < 0.01) break;
      }
    }
    // High ice, combed out by the wind.
    float up = shell(8500.0, d.y); vec2 q = d.xz * up / 1000.0 + uWhen * 0.012;
    vec2 w = vec2(q.x * 0.8 + q.y * 0.6, (q.y * 0.8 - q.x * 0.6) * 0.28);
    float ice = texture(uBlock, vec3(w / 26.0, 0.1)).b * 0.6 + texture(uBlock, vec3(w / 9.0 + 0.4, 0.6)).b * 0.4;
    ice = smoothstep(0.50, 0.80, ice) * (0.4 + 0.9 * texture(uBlock, vec3(w.x / 1.7, w.y / 1.7, 0.4)).g) * 0.42 * smoothstep(0.03, 0.25, d.y);
    vec3 iceCol = uSunCol * ${LOOK.above.toFixed(2)} * PI * (hg(dot(d, uSunDir), 0.72) * 0.5 + 0.07) + uSkyCol * 0.5;
    col += through * ice * iceCol; far += through * ice * up * 0.35; seen += through * ice; through *= 1.0 - ice;
    // Far clouds sink into the haze.
    if (seen > 0.0) { vec3 veil = texture2D(uAir, toMap(d)).rgb; float T = exp(-far / seen / 27000.0); col = col * T + veil * seen * (1.0 - T); }
    through = mix(1.0, through, smoothstep(0.0, 0.012, d.y)); col *= smoothstep(0.0, 0.012, d.y);
    gl_FragColor = vec4(min(col, vec3(12.0)), through);
  }`

const lookGLSL = /* glsl */ `
  ${mapGLSL}
  uniform sampler2D uAir; uniform sampler2D uOld; uniform sampler2D uNew; uniform float uMix; uniform vec3 uSunDir;
  vec3 look(vec3 d, float disc) {
    vec2 m = toMap(d); vec4 c = mix(textureLod(uOld, m, 0.0), textureLod(uNew, m, 0.0), uMix);
    vec3 s = textureLod(uAir, m, 0.0).rgb;
    // The sun itself, half a degree across, and the glare any eye or lens spreads round it.
    s = mix(s, vec3(dot(s, vec3(0.3, 0.6, 0.1))), ${LOOK.grey.toFixed(2)});
    float mu = dot(d, uSunDir);
    s += ${rgb(LOOK.tint)} * (smoothstep(0.999972, 0.999986, mu) * disc + 6.0 * exp(-(1.0 - mu) * 5200.0) + 0.9 * exp(-(1.0 - mu) * 1100.0) + 0.4 * exp(-(1.0 - mu) * 260.0));
    s = s * c.a + c.rgb;
    return mix(s, vec3(0.05, 0.13, 0.15), smoothstep(0.0, -0.1, d.y));
  }`

const REFLECT_EVERY = 25 // seconds between fresh reflections

/** The whole sky: worked out, not photographed, so the clouds can drift, and the backdrop, reflections and ambient light all agree. */
export class Sky {
  private uniforms = {
    ...shared,
    uAir: { value: null as THREE.Texture | null }, uBlock: { value: null as THREE.Texture | null },
    uOld: { value: null as THREE.Texture | null }, uNew: { value: null as THREE.Texture | null }, uMix: { value: 0 }, uWhen: { value: 0 },
  }
  private maps: THREE.WebGLRenderTarget[]
  private old: THREE.WebGLRenderTarget
  private now: THREE.WebGLRenderTarget
  private next: THREE.WebGLRenderTarget // being painted
  private clouds: FullQuad
  private tile = 0
  private cube: THREE.WebGLCubeRenderTarget // nothing but sky, for the haze and for lighting
  /** Sky and land together, as the sea mirrors them. */
  readonly reflection: THREE.WebGLCubeRenderTarget
  private eye: THREE.CubeCamera
  private box = new THREE.Scene()
  /** What stands round the bay, to be mirrored in it. */
  surroundings: THREE.Object3D | undefined
  private face = 6 // of the reflection, next to be drawn. 6 is done
  private reflected = 0
  private gl: THREE.WebGLRenderer

  constructor(gl: THREE.WebGLRenderer, scene: THREE.Scene, amount: SkyAmount) {
    this.gl = gl
    const u = this.uniforms
    const map = (w: number, h: number) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping })

    const air = map(512, 256)
    new FullQuad({ ...shared }, airFragment).render(gl, air)
    u.uAir.value = air.texture

    const N = 64
    const block = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false })
    Object.assign(block.texture, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter })
    const slice = { value: 0 }
    const quad = new FullQuad({ uSlice: slice }, blockFragment)
    for (let i = 0; i < N; i++) {
      slice.value = (i + 0.5) / N
      quad.render(gl, block, i)
    }
    u.uBlock.value = block.texture

    this.maps = [0, 1, 2].map(() => map(amount.width, Math.round(amount.width * 0.22)))
    this.clouds = new FullQuad(u, cloudFragment, { STEPS: amount.steps })
    u.uWhen.value = 400
    this.old = this.now = this.maps[0]
    // Piece by piece even now: one huge job could freeze a small graphics card.
    for (let i = 0; i < TILES[0] * TILES[1]; i++) this.paint(this.now, i)
    this.next = this.maps[1]
    u.uOld.value = u.uNew.value = this.now.texture

    const dome = (disc: number, side: THREE.Side) => new THREE.ShaderMaterial({
      side, depthWrite: false, uniforms: u,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position.z = gl_Position.w; }',
      fragmentShader: `${lookGLSL} varying vec3 vDir; void main() { gl_FragColor = vec4(look(normalize(vDir), ${disc.toFixed(1)}), 1.0); }`,
    })
    const ball = new THREE.SphereGeometry(10, 32, 16)
    const round = new THREE.Mesh(ball, dome(90, THREE.BackSide))
    round.frustumCulled = false // it is round every camera, wherever that stands
    this.box.add(round)
    const cube = (size: number) => new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
    this.cube = cube(256)
    this.reflection = cube(amount.cube)
    this.eye = new THREE.CubeCamera(1, 4000, this.cube)
    this.eye.position.set(0, 3, 10) // out where the waves are
    this.eye.updateMatrixWorld(true)
    this.eye.update(gl, this.box)
    const pmrem = new THREE.PMREMGenerator(gl)
    scene.environment = pmrem.fromCubemap(this.cube.texture).texture
    pmrem.dispose()
    shared.uSky.value = this.cube.texture

    const seen = new THREE.Mesh(ball, dome(90, THREE.BackSide))
    seen.frustumCulled = false
    seen.renderOrder = 900 // last of the solid things, so only the sky that shows is paid for
    scene.add(seen)
  }

  private paint(map: THREE.WebGLRenderTarget, tile: number) {
    const x = tile % TILES[0]
    const y = Math.floor(tile / TILES[0])
    const w = map.width / TILES[0]
    const h = map.height / TILES[1]
    map.scissorTest = true
    map.scissor.set(Math.floor(x * w), Math.floor(y * h), Math.ceil(w), Math.ceil(h))
    this.clouds.render(this.gl, map)
  }

  /** Draws one side of the reflection. All six at once would make a frame late. */
  private mirror(face: number) {
    const { gl, reflection: cube, eye, surroundings } = this
    const old = gl.getRenderTarget()
    const clears = gl.autoClear
    cube.texture.generateMipmaps = false
    const lens = eye.children[face] as THREE.PerspectiveCamera
    this.cube.texture.generateMipmaps = face === 5
    gl.setRenderTarget(this.cube, face)
    gl.render(this.box, lens)
    gl.setRenderTarget(cube, face)
    gl.render(this.box, lens)
    const home = surroundings?.parent
    if (surroundings && home) {
      gl.autoClear = false
      cube.texture.generateMipmaps = face === 5
      this.yard.add(surroundings)
      gl.render(this.yard, lens)
      home.add(surroundings)
    }
    gl.autoClear = clears
    cube.texture.generateMipmaps = true
    gl.setRenderTarget(old)
  }
  private yard = new THREE.Scene()

  /** The whole of it, now. For while the game loads. */
  reflect() {
    for (let i = 0; i < 6; i++) this.mirror(i)
    this.face = 6
  }

  /** Repaints a small part of the clouds each frame, and fades from one finished sky to the next. */
  update(time: number) {
    const u = this.uniforms
    if (this.face < 6) this.mirror(this.face++)
    if (this.tile === 0) u.uWhen.value = 400 + time
    this.paint(this.next, this.tile)
    this.tile++
    const all = TILES[0] * TILES[1]
    u.uMix.value = this.tile / all
    if (this.tile < all) return
    this.tile = 0
    this.old = this.now
    this.now = this.next
    this.next = this.maps.find((m) => m !== this.old && m !== this.now)!
    u.uOld.value = this.old.texture
    u.uNew.value = this.now.texture
    u.uMix.value = 0
    if (time > this.reflected + REFLECT_EVERY) {
      this.reflected = time
      this.face = 0
    }
  }
}
const TILES = [16, 6]
