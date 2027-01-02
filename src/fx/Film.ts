import * as THREE from 'three'
import type { UnderwaterPass } from '../ocean/Underwater'
import { LOOK, rgb } from '../world/looks'
import { FullQuad } from './FullQuad'
import { MotionBlur } from './MotionBlur'

const GLOWS = 5
const HDR = { type: THREE.HalfFloatType, depthBuffer: false } as const

/**
 * The camera's glass and film. The scene is drawn once, in full brightness; then only what the moment needs is laid over it:
 * water when the lens is under, smear when it moves. One last pass does glow, exposure, contrast and colour together.
 *
 * All the pictures in between are made once, at the largest size they will ever need. When the machine falls behind, a
 * smaller corner of each is used. Nothing is thrown away or made again, so changing the sharpness never causes a hitch.
 */
export class Film {
  /** Share of full sharpness, along each side. */
  scale = 1
  /** 1 just up from below, falling to 0 as the water runs off the glass. */
  drip = 0
  focus = 6
  readonly motion: MotionBlur | undefined
  private shot: THREE.WebGLRenderTarget
  private work: THREE.WebGLRenderTarget[]
  private glows: THREE.WebGLRenderTarget[]
  private used = new THREE.Vector2(1, 1) // the part of each picture in use
  private size = new THREE.Vector2()
  private down: FullQuad
  private up: FullQuad
  private print: FullQuad
  private hold = new THREE.WebGLRenderTarget(4, 4, HDR) // the last picture before a cut
  private copy = new FullQuad({ tFrom: { value: null }, uUsed: { value: this.used } }, 'uniform sampler2D tFrom; uniform vec2 uUsed; varying vec2 vUv; void main() { gl_FragColor = texture2D(tFrom, vUv * uUsed); }')
  private last: THREE.Texture | undefined
  private cutAt = -9
  private gl: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private water: UnderwaterPass

  constructor(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, samples: number, water: UnderwaterPass, blur: boolean) {
    this.gl = gl
    this.scene = scene
    this.camera = camera
    this.water = water
    gl.toneMapping = THREE.AgXToneMapping
    gl.toneMappingExposure = LOOK.exposure
    this.shot = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples, depthTexture: new THREE.DepthTexture(4, 4) })
    this.work = [0, 1].map(() => new THREE.WebGLRenderTarget(4, 4, HDR))
    this.glows = Array.from({ length: GLOWS }, () => new THREE.WebGLRenderTarget(4, 4, HDR))
    this.motion = blur ? new MotionBlur(camera) : undefined

    // Each step gathers the one before into a quarter of the pixels, then the way back spreads them out again: a wide soft glow for very little.
    this.down = new FullQuad({ tFrom: { value: null }, uUsed: { value: new THREE.Vector2() }, uStep: { value: new THREE.Vector2() }, uFirst: { value: 0 } }, /* glsl */ `
      uniform sampler2D tFrom; uniform vec2 uUsed; uniform vec2 uStep; uniform float uFirst; varying vec2 vUv;
      vec3 get(vec2 o) { return min(texture2D(tFrom, clamp(vUv * uUsed + o * uStep, uStep, uUsed - uStep)).rgb, vec3(60.0)); }
      // Only what is brighter than paper glows, and a lone hot pixel may not shout down its neighbours.
      vec4 hot(vec3 c) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(1.6, 4.2, l); return vec4(c, 1.0) / (1.0 + l); }
      void main() {
        if (uFirst > 0.5) { vec4 s = hot(get(vec2(-1.0))) + hot(get(vec2(1.0, -1.0))) + hot(get(vec2(-1.0, 1.0))) + hot(get(vec2(1.0))); gl_FragColor = vec4(s.rgb / s.w, 1.0); return; }
        vec3 s = get(vec2(0.0)) * 0.25 + (get(vec2(-1.0)) + get(vec2(1.0, -1.0)) + get(vec2(-1.0, 1.0)) + get(vec2(1.0))) * 0.1875;
        gl_FragColor = vec4(s, 1.0);
      }`)
    this.up = new FullQuad({ tFrom: { value: null }, uStep: { value: new THREE.Vector2() } }, /* glsl */ `
      uniform sampler2D tFrom; uniform vec2 uStep; varying vec2 vUv;
      vec3 get(float x, float y) { return texture2D(tFrom, vUv + vec2(x, y) * uStep).rgb; }
      void main() { gl_FragColor = vec4(get(0.0, 0.0) * 0.25 + (get(-1.0, 0.0) + get(1.0, 0.0) + get(0.0, -1.0) + get(0.0, 1.0)) * 0.125 + (get(-1.0, -1.0) + get(1.0, -1.0) + get(-1.0, 1.0) + get(1.0, 1.0)) * 0.0625, 1.0); }`)
    this.up.material.transparent = true
    this.up.material.blending = THREE.AdditiveBlending

    this.print = new FullQuad({
      tScene: { value: null }, tGlow: { value: null }, tDepth: { value: null }, tHold: { value: this.hold.texture }, uHold: { value: 0 }, uUsed: { value: this.used }, uPixel: { value: new THREE.Vector2() },
      uTime: { value: 0 }, uDrip: { value: 0 }, uFocus: { value: 6 }, uLens: { value: new THREE.Vector3() }, uCrisp: { value: 0 },
    }, /* glsl */ `
      uniform sampler2D tScene; uniform sampler2D tGlow; uniform sampler2D tDepth; uniform sampler2D tHold; uniform float uHold; uniform vec2 uUsed; uniform vec2 uPixel;
      uniform float uTime; uniform float uDrip; uniform float uFocus; uniform vec3 uLens; uniform float uCrisp; varying vec2 vUv;
      vec3 get(vec2 uv) { return texture2D(tScene, clamp(uv * uUsed, uPixel * 0.5, uUsed - uPixel * 0.5)).rgb; }
      float away(vec2 uv) { float z = texture2D(tDepth, uv * uUsed).r; return uLens.x * uLens.y / (uLens.y - z * (uLens.y - uLens.x)); }
      float blurAt(float d) { return clamp((1.0 - uFocus / max(d, 0.1)) * ${LOOK.lens.toFixed(2)} - 0.04, 0.0, 1.0) * 0.0042; } // of the picture's height
      float quiet(vec3 c) { return 1.0 / (1.0 + max(c.r, max(c.g, c.b))); }
      void main() {
        vec2 uv = vUv;
        if (uDrip > 0.0) {
          // Just up from below: water sheets off the glass and breaks into drops that run down it.
          uv += uDrip * uDrip * 0.006 * vec2(sin(vUv.y * 9.0 + uTime * 5.0) + sin(vUv.x * 13.0), cos(vUv.x * 8.0 + uTime * 3.0));
          for (int i = 0; i < 2; i++) {
            float k = float(i); vec2 g = vUv * vec2(15.0 + 12.0 * k, 5.0 + 5.0 * k); float col = floor(g.x), r = fract(sin(col * 91.7 + k * 13.0) * 4375.5);
            g.y += uTime * (0.25 + 1.1 * r * r) + r * 9.0; vec2 c = fract(g) - vec2(0.3 + 0.4 * r, 0.35); float id = fract(sin(dot(vec2(col, floor(g.y)), vec2(12.9, 78.2)) + k) * 43758.5);
            c.y *= c.y > 0.0 ? 0.55 : 1.3;
            float in1 = smoothstep(0.30, 0.10, length(c)) * step(1.0 - 0.75 * uDrip, id);
            uv -= c * in1 * vec2(0.035, 0.055) * (1.0 - 0.4 * k);
          }
        }
        vec3 c = get(uv);
        #if ${LOOK.lens > 0 ? 1 : 0}
          // A long lens holds one distance sharp. What is behind him softens; he never bleeds into it.
          float here = away(uv), wide = blurAt(here);
          if (wide > 0.0004) {
            float w = quiet(c); vec3 sum = c * w;
            for (int i = 1; i < 28; i++) {
              float r = sqrt(float(i) / 28.0), a = float(i) * 2.39996; vec2 at = uv + vec2(cos(a) / uLens.z, sin(a)) * r * wide;
              vec3 s = get(at); float k = step(here * 0.7, away(at)) * quiet(s); sum += s * k; w += k;
            }
            c = sum / w;
          }
        #endif
        if (uCrisp > 0.0) {
          // Drawn smaller than the screen: bring the edges back without ringing.
          vec2 p = uPixel / uUsed; vec3 n = get(uv + vec2(0.0, p.y)), s = get(uv - vec2(0.0, p.y)), e = get(uv + vec2(p.x, 0.0)), w = get(uv - vec2(p.x, 0.0));
          c = clamp(c + (c * 4.0 - n - s - e - w) * 0.22 * uCrisp, min(c, min(min(n, s), min(e, w))), max(c, max(max(n, s), max(e, w))));
        }
        c += texture2D(tGlow, uv).rgb * ${(LOOK.bloom * 0.42).toFixed(3)};
        // One shot melts into the next.
        if (uHold > 0.0) c = mix(c, texture2D(tHold, vUv).rgb, uHold);
        #ifdef TONE_MAPPING
          c = toneMapping(c);
        #endif
        c = linearToOutputTexel(vec4(c, 1.0)).rgb;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, ${LOOK.colour.toFixed(2)});            // AgX is gentle: give back some colour
        c = mix(c, c * c * (3.0 - 2.0 * c), ${LOOK.contrast.toFixed(2)}); // and contrast
        c *= mix(${rgb(LOOK.shadows)}, ${rgb(LOOK.lights)}, smoothstep(0.1, 0.8, l));
        c *= 1.0 - 0.32 * dot(vUv - 0.5, vUv - 0.5) * 1.6;
        c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * ${Math.max(LOOK.grain, 0.008).toFixed(3)};
        gl_FragColor = vec4(c, 1.0);
      }`)
  }

  /** In real pixels. Only for when the window itself changes. */
  setSize(w: number, h: number) {
    w = Math.max(4, Math.round(w))
    h = Math.max(4, Math.round(h))
    if (this.size.x === w && this.size.y === h) return
    this.size.set(w, h)
    this.shot.setSize(w, h)
    this.work.forEach((t) => t.setSize(w, h))
    this.last = undefined
    this.hold.setSize(w >> 1, h >> 1)
    this.glows.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 2)), Math.max(2, h >> (i + 2))))
  }

  /** The camera is about to be somewhere else. Keeps what it saw last, and melts it into what it sees next. */
  dissolve(time: number) {
    if (!this.last) return
    this.copy.uniforms.tFrom.value = this.last
    this.copy.render(this.gl, this.hold)
    this.cutAt = time
    this.motion?.cut()
  }

  /** Draws everything there is, once, so that nothing has to be prepared in the middle of a wave. */
  async rehearse(time: number) {
    const { gl, scene, camera, shot } = this
    const hidden: THREE.Object3D[] = []
    const culled: THREE.Object3D[] = []
    const reveal = () => scene.traverse((o) => {
      if (!o.visible) hidden.push(o), (o.visible = true)
      if (o.frustumCulled) culled.push(o), (o.frustumCulled = false)
    })
    const restore = () => {
      hidden.splice(0).forEach((o) => (o.visible = false))
      culled.splice(0).forEach((o) => (o.frustumCulled = true))
    }
    reveal()
    const old = gl.getRenderTarget()
    gl.setRenderTarget(shot) // what a shader is made into depends on what it will draw on
    const made = gl.compileAsync(scene, camera)
    gl.setRenderTarget(old)
    restore()
    await Promise.race([made, new Promise((r) => setTimeout(r, 15000))])
    reveal()
    const dry = this.water.enabled
    this.water.enabled = true
    this.motion?.rehearse()
    this.render(time)
    this.dissolve(time)
    this.render(time)
    this.cutAt = -9
    this.water.enabled = dry
    restore()
  }

  render(time: number) {
    const { gl, size, used, shot, work, glows, camera, water, motion } = this
    const w = Math.max(4, Math.round(size.x * this.scale))
    const h = Math.max(4, Math.round(size.y * this.scale))
    used.set(w / size.x, h / size.y)
    for (const t of [shot, work[0], work[1]]) {
      t.viewport.set(0, 0, w, h)
      t.scissor.set(0, 0, w, h)
      t.scissorTest = true
    }
    gl.setRenderTarget(shot)
    gl.render(this.scene, camera)

    let now = shot
    let next = work[0]
    const swap = () => {
      now = next
      next = now === work[0] ? work[1] : work[0]
    }
    if (water.enabled) water.render(gl, next, now.texture, shot.depthTexture!, used), swap()
    if (motion?.render(gl, next, now.texture, shot.depthTexture!, used)) swap()

    this.last = now.texture
    const { down, up, print } = this
    let from: THREE.WebGLRenderTarget = now
    glows.forEach((to, i) => {
      const u = down.uniforms
      u.tFrom.value = from.texture
      ;(u.uUsed.value as THREE.Vector2).copy(i ? ONE : used)
      ;(u.uStep.value as THREE.Vector2).set(1 / from.width, 1 / from.height)
      u.uFirst.value = i ? 0 : 1
      down.render(gl, to)
      from = to
    })
    const clears = gl.autoClear
    gl.autoClear = false
    for (let i = GLOWS - 1; i > 0; i--) {
      up.uniforms.tFrom.value = glows[i].texture
      ;(up.uniforms.uStep.value as THREE.Vector2).set(1 / glows[i].width, 1 / glows[i].height)
      up.render(gl, glows[i - 1])
    }
    gl.autoClear = clears

    const u = print.uniforms
    u.tScene.value = now.texture
    u.tGlow.value = glows[0].texture
    u.tDepth.value = shot.depthTexture
    ;(u.uPixel.value as THREE.Vector2).set(1 / size.x, 1 / size.y)
    ;(u.uLens.value as THREE.Vector3).set(camera.near, camera.far, camera.aspect)
    u.uTime.value = time % 100
    const since = THREE.MathUtils.clamp((time - this.cutAt) / 0.42, 0, 1)
    u.uHold.value = 1 - since * since * (3 - 2 * since)
    u.uDrip.value = this.drip
    u.uFocus.value = this.focus
    u.uCrisp.value = Math.min(1, (1 - this.scale) * 2.5)
    print.render(gl, null)
  }
}
const ONE = new THREE.Vector2(1, 1)
