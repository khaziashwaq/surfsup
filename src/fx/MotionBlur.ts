import * as THREE from 'three'
import { FullQuad } from './FullQuad'

/**
 * What a film camera's shutter does: things smear along the way they cross the frame while it is open.
 * The rider moves with the lens, so he and his board stay sharp while the wave streaks past.
 */
export class MotionBlur {
  private camera: THREE.PerspectiveCamera
  private was = new THREE.Matrix4()
  private old = new THREE.Vector3()
  private fresh = true
  private moving = 0
  private unproject = new THREE.Matrix4()
  private place = new THREE.Vector3()
  private quad = new FullQuad(
    { tScene: { value: null }, tDepth: { value: null }, uUsed: { value: new THREE.Vector2() }, uUnproject: { value: this.unproject }, uWas: { value: new THREE.Matrix4() }, uRider: { value: new THREE.Vector3() }, uMoved: { value: new THREE.Vector3() }, uOpen: { value: 0 } },
    /* glsl */ `
      uniform sampler2D tScene; uniform vec2 uUsed; uniform sampler2D tDepth; uniform mat4 uUnproject; uniform mat4 uWas; uniform vec3 uRider; uniform vec3 uMoved; uniform float uOpen; varying vec2 vUv;
      vec2 smear(vec2 uv) {
        vec4 p = uUnproject * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv * uUsed).r * 2.0 - 1.0, 1.0); p /= p.w;
        p.xyz -= uMoved * smoothstep(2.6, 1.2, distance(p.xyz, uRider));
        vec4 q = uWas * p; vec2 v = (uv - (q.xy / q.w * 0.5 + 0.5)) * uOpen; float l = length(v);
        return q.w > 0.0 ? v * min(1.0, 0.035 / max(l, 1e-5)) : vec2(0.0);
      }
      void main() {
        vec2 v = smear(vUv); vec4 c = texture2D(tScene, vUv * uUsed);
        if (dot(v, v) < 1e-6) { gl_FragColor = c; return; }
        float shift = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5, w = 1.0, mine = length(v);
        for (int i = 0; i < 9; i++) {
          vec2 uv = vUv + v * ((float(i) + shift) / 8.0 - 0.5);
          // Sharp things must not leak into the smear around them.
          float k = clamp(length(smear(uv)) / mine * 1.4 - 0.2, 0.0, 1.0);
          c += texture2D(tScene, clamp(uv, 0.001, 0.999) * uUsed) * k; w += k;
        }
        gl_FragColor = c / w;
      }`,
  )

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera
  }

  /** Once a frame, before drawing. */
  follow(rider: { x: number; y: number; z: number }, dt: number, up = 0) {
    const u = this.quad.uniforms
    const jump = this.old.distanceTo(rider as THREE.Vector3) > 3
    ;(u.uMoved.value as THREE.Vector3).copy(rider as THREE.Vector3).sub(this.old)
    this.old.copy(rider as THREE.Vector3)
    ;(u.uRider.value as THREE.Vector3).copy(this.old).y += up // the middle of what stays sharp
    // Open for a ninetieth of a second however fast the game runs, so it looks the same everywhere.
    u.uOpen.value = this.fresh || jump ? 0 : Math.min(1, 1 / 90 / Math.max(dt, 0.001))
    this.fresh = false
  }

  /** The next picture is from somewhere else, and nothing in it has moved. */
  cut() {
    this.quad.uniforms.uOpen.value = 0
  }
  /** Draws the next one whatever happens. */
  rehearse() {
    this.forced = true
  }
  private forced = false

  /** Says whether there was anything to smear. Standing still, nothing is drawn. */
  render(gl: THREE.WebGLRenderer, to: THREE.WebGLRenderTarget, scene: THREE.Texture, depth: THREE.Texture, used: THREE.Vector2) {
    const u = this.quad.uniforms
    const { camera, unproject } = this
    unproject.copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse)
    const was = (u.uWas.value as THREE.Matrix4).copy(this.was)
    this.was.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
    // How far something ten metres away, and something at the edge of the picture, has crossed it since the last frame.
    this.moving = 0
    for (const x of [0, 0.8]) {
      const p = this.place.set(x, 0, 0.99).applyMatrix4(unproject).applyMatrix4(was)
      this.moving = Math.max(this.moving, Math.hypot(p.x - x, p.y))
    }
    const forced = this.forced
    this.forced = false
    if (!forced && (!u.uOpen.value || this.moving * (u.uOpen.value as number) < 0.0012)) return false
    u.tScene.value = scene
    u.tDepth.value = depth
    ;(u.uUsed.value as THREE.Vector2).copy(used)
    this.quad.render(gl, to)
    return true
  }
}
