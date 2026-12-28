import * as THREE from 'three'
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

/** Remembers where the depth of the drawn scene is, because later passes swap the pictures round. */
export class DepthTap extends Pass {
  texture: THREE.Texture | null = null
  constructor() {
    super()
    this.needsSwap = false
  }
  render(_: THREE.WebGLRenderer, __: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    this.texture = read.depthTexture
  }
}

/**
 * What a film camera's shutter does: things smear along the way they cross the frame while it is open.
 * The rider moves with the lens, so he and his board stay sharp while the wave streaks past.
 */
export class MotionBlur extends Pass {
  private camera: THREE.PerspectiveCamera
  private depth: DepthTap
  private was = new THREE.Matrix4()
  private old = new THREE.Vector3()
  private fresh = true
  private material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { tScene: { value: null }, tDepth: { value: null }, uUnproject: { value: new THREE.Matrix4() }, uWas: { value: new THREE.Matrix4() }, uRider: { value: new THREE.Vector3() }, uMoved: { value: new THREE.Vector3() }, uOpen: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D tScene; uniform sampler2D tDepth; uniform mat4 uUnproject; uniform mat4 uWas; uniform vec3 uRider; uniform vec3 uMoved; uniform float uOpen; varying vec2 vUv;
      vec2 smear(vec2 uv) {
        vec4 p = uUnproject * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).r * 2.0 - 1.0, 1.0); p /= p.w;
        p.xyz -= uMoved * smoothstep(2.6, 1.2, distance(p.xyz, uRider));
        vec4 q = uWas * p; vec2 v = (uv - (q.xy / q.w * 0.5 + 0.5)) * uOpen; float l = length(v);
        return q.w > 0.0 ? v * min(1.0, 0.035 / max(l, 1e-5)) : vec2(0.0);
      }
      void main() {
        vec2 v = smear(vUv); vec4 c = texture2D(tScene, vUv);
        if (dot(v, v) < 1e-6) { gl_FragColor = c; return; }
        float shift = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5, w = 1.0, mine = length(v);
        for (int i = 0; i < 9; i++) {
          vec2 uv = vUv + v * ((float(i) + shift) / 8.0 - 0.5);
          // Sharp things must not leak into the smear around them.
          float k = clamp(length(smear(uv)) / mine * 1.4 - 0.2, 0.0, 1.0);
          c += texture2D(tScene, uv) * k; w += k;
        }
        gl_FragColor = c / w;
      }`,
  })
  private quad = new FullScreenQuad(this.material)

  constructor(camera: THREE.PerspectiveCamera, depth: DepthTap) {
    super()
    this.camera = camera
    this.depth = depth
  }

  /** Once a frame, before drawing. */
  follow(rider: { x: number; y: number; z: number }, dt: number, up = 0) {
    const u = this.material.uniforms
    const jump = this.old.distanceTo(rider as THREE.Vector3) > 3
    ;(u.uMoved.value as THREE.Vector3).copy(rider as THREE.Vector3).sub(this.old)
    this.old.copy(rider as THREE.Vector3)
    ;(u.uRider.value as THREE.Vector3).copy(this.old).y += up // the middle of what stays sharp
    // Open for a ninetieth of a second however fast the game runs, so it looks the same everywhere.
    u.uOpen.value = this.fresh || jump ? 0 : Math.min(1, 1 / 90 / Math.max(dt, 0.001))
    this.fresh = false
  }

  render(renderer: THREE.WebGLRenderer, write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget) {
    const u = this.material.uniforms
    const { camera } = this
    u.tScene.value = read.texture
    u.tDepth.value = this.depth.texture
    ;(u.uUnproject.value as THREE.Matrix4).copy(camera.matrixWorld).multiply(camera.projectionMatrixInverse)
    ;(u.uWas.value as THREE.Matrix4).copy(this.was)
    this.was.copy(camera.projectionMatrix).multiply(camera.matrixWorldInverse)
    renderer.setRenderTarget(this.renderToScreen ? null : write)
    this.quad.render(renderer)
  }
}
