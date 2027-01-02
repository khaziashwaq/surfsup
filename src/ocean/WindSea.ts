import * as THREE from 'three'

/**
 * The small waves the wind makes, from fifteen metres long down to ripples a finger wide. Three patches of sea of
 * different sizes are each filled with thousands of waves, drawn from the spectrum a real sea has: every size of wave
 * is about as steep as every other, which is what makes water look like water from any distance. They are added up by
 * a Fourier transform on the graphics card, every frame.
 */

/** How wide each patch is, in metres, and the sizes of wave it holds. None divides another, so the repeats never line up. */
export const PATCHES = [
  { tile: 53, long: 15, short: 2.3 },
  { tile: 11.7, long: 2.3, short: 0.44 },
  { tile: 2.3, long: 0.44, short: 0.02 },
]
const TILES = PATCHES.length
/** How far crests are pinched together. 0 is a smooth sine. */
const PINCH = 0.9

const vertexShader = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }'

/** The starting state: how big each wave is, and where in its cycle. Waves run mostly towards the beach, a few against. */
function spectrum(N: number, strength: number) {
  const data = new Float32Array(N * TILES * N * 4)
  let seed = 41
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd())
  PATCHES.forEach(({ tile, long, short }, t) => {
    const dk = (2 * Math.PI) / tile
    const lo = (2 * Math.PI) / long
    const hi = (2 * Math.PI) / short
    const h = new Float32Array(N * N * 2)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const kx = (i < N / 2 ? i : i - N) * dk
      const kz = (j < N / 2 ? j : j - N) * dk
      const k = Math.hypot(kx, kz)
      if (k < lo || k >= hi || i === N / 2 || j === N / 2) continue
      // Spread wider the shorter they are: long ones march together, ripples go every way.
      const along = kz / k
      const narrow = 3.2 / (1 + 0.55 * Math.log2(Math.max(1, k / 0.5)))
      const facing = Math.pow(0.5 + 0.5 * along, narrow * 2) + 0.07
      const room = narrow < 1.5 ? 0.30 : 0.42
      // Equal steepness at every size, easing in for the longest, which the swell already covers.
      const power = (strength * facing * room * Math.exp(-((0.62 / k) ** 2))) / k ** 4
      const a = Math.sqrt(power * dk * dk * 0.5) * Math.SQRT1_2
      h[(j * N + i) * 2] = gauss() * a
      h[(j * N + i) * 2 + 1] = gauss() * a
    }
    // Each texel also carries the wave going the opposite way, so one look-up gives the whole answer.
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const at = (j * N * TILES + t * N + i) * 4
      const a = (j * N + i) * 2
      const b = (((N - j) % N) * N + ((N - i) % N)) * 2
      data[at] = h[a]
      data[at + 1] = h[a + 1]
      data[at + 2] = h[b]
      data[at + 3] = -h[b + 1]
    }
  })
  const map = new THREE.DataTexture(data, N * TILES, N, THREE.RGBAFormat, THREE.FloatType)
  map.needsUpdate = true
  return map
}

export class WindSea {
  /** Per patch: (sideways x, height, sideways z, how squeezed), for moving the surface. */
  readonly shift: THREE.Texture[]
  /** Per patch: (slope x, slope z, slope squared, how squeezed), for lighting it. Its averages say how rough far water is. */
  readonly slope: THREE.Texture[]
  private scene = new THREE.Scene()
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private begin: THREE.ShaderMaterial
  private fold: THREE.ShaderMaterial
  private finish: THREE.ShaderMaterial
  private work: THREE.WebGLRenderTarget[]
  private out: THREE.WebGLRenderTarget[]
  private N: number

  constructor(renderer: THREE.WebGLRenderer, N: number, strength: number) {
    this.N = N
    const type = renderer.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType
    this.work = [0, 1].map(() => new THREE.WebGLRenderTarget(N * TILES, N, { count: 2, type, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false }))
    this.out = PATCHES.map(() => {
      const t = new THREE.WebGLRenderTarget(N, N, {
        count: 2, type: THREE.HalfFloatType, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false,
      })
      t.textures[1].anisotropy = 8
      return t
    })
    this.shift = this.out.map((t) => t.textures[0])
    this.slope = this.out.map((t) => t.textures[1])

    const material = (uniforms: Record<string, THREE.IUniform>, main: string) => new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, uniforms, vertexShader,
      fragmentShader: `precision highp float; precision highp sampler2D; varying vec2 vUv; layout(location = 0) out vec4 A; layout(location = 1) out vec4 B; const int N = ${N};\n${main}`,
    })
    this.begin = material({ uStart: { value: spectrum(N, strength) }, uTime: { value: 0 } }, /* glsl */ `
      uniform sampler2D uStart; uniform float uTime;
      const float TILE[${TILES}] = float[](${PATCHES.map((p) => p.tile.toFixed(3)).join(', ')});
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), i = ivec2(at.x % N, at.y);
        vec2 k = vec2(i.x < N / 2 ? i.x : i.x - N, i.y < N / 2 ? i.y : i.y - N) * 6.2831853 / TILE[at.x / N];
        float m = max(length(k), 1e-4), w = sqrt(9.81 * m + 7.4e-5 * m * m * m) * uTime;
        vec4 s = texelFetch(uStart, at, 0); vec2 e = vec2(cos(w), -sin(w));
        vec2 h = vec2(s.x * e.x - s.y * e.y, s.x * e.y + s.y * e.x) + vec2(s.z * e.x + s.w * e.y, s.w * e.x - s.z * e.y);
        vec2 ih = vec2(-h.y, h.x), u = k / m;
        // Two real answers travel in each complex number.
        vec2 dx = ih * u.x, dz = ih * u.y, dxz = -h * k.x * u.y, sx = ih * k.x, sz = ih * k.y, dxx = -h * k.x * u.x, dzz = -h * k.y * u.y;
        A = vec4(dx + vec2(-dz.y, dz.x), h + vec2(-dxz.y, dxz.x));
        B = vec4(sx + vec2(-sz.y, sz.x), dxx + vec2(-dzz.y, dzz.x));
      }`)
    this.fold = material({ uA: { value: null }, uB: { value: null }, uSpan: { value: 2 }, uDown: { value: 0 } }, /* glsl */ `
      uniform sampler2D uA; uniform sampler2D uB; uniform int uSpan; uniform int uDown;
      vec4 turn(vec4 v, vec2 t) { return vec4(v.x * t.x - v.y * t.y, v.x * t.y + v.y * t.x, v.z * t.x - v.w * t.y, v.z * t.y + v.w * t.x); }
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy); int patchAt = at.x / N * N, i = uDown == 1 ? at.y : at.x - patchAt, half_ = uSpan / 2;
        int even = (i / uSpan) * half_ + i % half_, odd = even + N / 2;
        ivec2 a = uDown == 1 ? ivec2(at.x, even) : ivec2(patchAt + even, at.y), b = uDown == 1 ? ivec2(at.x, odd) : ivec2(patchAt + odd, at.y);
        float w = 6.2831853 * float(i) / float(uSpan); vec2 t = vec2(cos(w), sin(w));
        A = texelFetch(uA, a, 0) + turn(texelFetch(uA, b, 0), t);
        B = texelFetch(uB, a, 0) + turn(texelFetch(uB, b, 0), t);
      }`)
    this.finish = material({ uA: { value: null }, uB: { value: null }, uPatch: { value: 0 } }, /* glsl */ `
      uniform sampler2D uA; uniform sampler2D uB; uniform int uPatch;
      const float PINCH = ${PINCH.toFixed(2)};
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy) + ivec2(uPatch * N, 0);
        vec4 a = texelFetch(uA, at, 0), b = texelFetch(uB, at, 0);
        float xx = 1.0 + PINCH * b.z, zz = 1.0 + PINCH * b.w, squeeze = xx * zz - PINCH * PINCH * a.w * a.w;
        vec2 s = b.xy / max(vec2(xx, zz), 0.35);
        A = vec4(a.x * PINCH, a.z, a.y * PINCH, squeeze);
        B = vec4(s, dot(s, s), squeeze);
      }`)
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.begin)
    this.quad.frustumCulled = false
    this.scene.add(this.quad)
  }

  private draw(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget) {
    this.quad.material = material
    renderer.setRenderTarget(target)
    renderer.render(this.scene, this.camera)
  }

  update(renderer: THREE.WebGLRenderer, time: number) {
    const { begin, fold, finish, N } = this
    let [now, next] = this.work
    const old = renderer.getRenderTarget()
    begin.uniforms.uTime.value = time
    this.draw(renderer, begin, now)
    for (let down = 0; down < 2; down++) for (let span = 2; span <= N; span *= 2) {
      const u = fold.uniforms
      u.uA.value = now.textures[0]
      u.uB.value = now.textures[1]
      u.uSpan.value = span
      u.uDown.value = down
      this.draw(renderer, fold, next)
      const was = now
      now = next
      next = was
    }
    for (let i = 0; i < TILES; i++) {
      finish.uniforms.uA.value = now.textures[0]
      finish.uniforms.uB.value = now.textures[1]
      finish.uniforms.uPatch.value = i
      this.draw(renderer, finish, this.out[i])
    }
    renderer.setRenderTarget(old)
  }
}
