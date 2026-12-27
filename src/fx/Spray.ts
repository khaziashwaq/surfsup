import * as THREE from 'three'
import { shared } from '../world/light'
import { noiseMapGLSL } from '../world/noise'

const COUNT = 3600

/** Water thrown up by the board: streaking droplets, with a little mist among them. */
export class Spray {
  private pos = new Float32Array(COUNT * 3)
  private vel = new Float32Array(COUNT * 3)
  private look = new Float32Array(COUNT * 3) // size, life, mist
  private next = 0
  private geo = new THREE.InstancedBufferGeometry()

  constructor(parent: THREE.Object3D) {
    const g = this.geo
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.instanceCount = COUNT
    g.setAttribute('aPos', new THREE.InstancedBufferAttribute(this.pos, 3))
    g.setAttribute('aVel', new THREE.InstancedBufferAttribute(this.vel, 3))
    g.setAttribute('aLook', new THREE.InstancedBufferAttribute(this.look, 3))
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: shared,
        vertexShader: /* glsl */ `
          attribute vec3 aPos; attribute vec3 aVel; attribute vec3 aLook; varying vec2 vQ; varying vec3 vLook; varying float vSeed;
          void main() {
            vec4 c = viewMatrix * vec4(aPos, 1.0); vec2 v = (viewMatrix * vec4(aVel, 0.0)).xy;
            float speed = length(v), age = 1.0 - aLook.y; vec2 along = speed > 0.01 ? v / speed : vec2(1.0, 0.0);
            // A drop right by the lens is a fleck, never a blob.
            float size = min(aLook.x, mix(-c.z * 0.0024, 1.0, aLook.z)) * mix(2.9, 1.0, aLook.z) * (1.0 + aLook.z * age * 3.0), stretch = mix(1.0 + speed * 0.4, 1.0, aLook.z);
            c.xy += along * position.x * size * stretch + vec2(-along.y, along.x) * position.y * size;
            vQ = position.xy; vLook = vec3(aLook.x, aLook.y * smoothstep(0.4, 1.4, -c.z), aLook.z); vSeed = fract(float(gl_InstanceID) * 0.618) * 50.0;
            gl_Position = aLook.y > 0.0 ? projectionMatrix * c : vec4(2.0, 2.0, 2.0, 1.0);
          }`,
        fragmentShader: /* glsl */ `
          ${noiseMapGLSL}
          uniform vec3 uSunCol; uniform vec3 uSkyCol; varying vec2 vQ; varying vec3 vLook; varying float vSeed;
          void main() {
            float r = length(vQ); if (r > 1.0) discard;
            // Thrown water is in pieces of every size: each speck is a few drops flying together, clear in the middle and lit at the edge.
            float drop = 0.0, lit = 0.0;
            for (int i = 0; i < 5; i++) {
              vec2 h = fract(sin(vec2(float(i) * 12.99 + vSeed, float(i) * 78.23 + vSeed * 1.7)) * 43758.5); float big = 0.10 + 0.27 * h.x * h.y;
              vec2 q = (vQ - (h - 0.5) * 1.35) / big; float k = smoothstep(1.0, 0.55, length(q));
              drop = max(drop, k); lit = max(lit, k * smoothstep(-0.2, 0.9, dot(q, vec2(0.5, 0.75))));
            }
            drop *= min(vLook.y * 2.0, 1.0) * (0.30 + 0.60 * lit);
            float mist = smoothstep(0.3, 0.8, (1.0 - r) + fbm(vQ * 1.8 + vSeed) - 0.4) * vLook.y * vLook.y * 0.34 * (0.35 + 0.65 * smoothstep(0.35, 0.7, vnoise(vQ * 11.0 + vSeed)));
            gl_FragColor = vec4(uSunCol * mix(0.30 + 0.55 * lit, 0.55, vLook.z) + uSkyCol, mix(drop, mist, vLook.z));
          }`,
      }),
    )
    mesh.frustumCulled = false
    mesh.renderOrder = 4
    parent.add(mesh)
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number) {
    const i = this.next
    this.next = (i + 1) % COUNT
    const r = () => (Math.random() + Math.random() - 1) * spread
    this.pos.set([x + r() * 0.12, y + Math.random() * 0.04, z + r() * 0.12], i * 3)
    const k = 0.55 + Math.random() * 0.75
    this.vel.set([vx * k + r(), vy * k + r() * 0.5, vz * k + r()], i * 3)
    const mist = Math.random() < 0.1 ? 1 : 0
    this.look.set([mist ? 0.03 + Math.random() * 0.06 : 0.003 + 0.008 * Math.random() ** 3, 1, mist], i * 3)
  }

  update(dt: number) {
    for (let i = 0; i < COUNT; i++) {
      const o = i * 3
      if (this.look[o + 1] <= 0) continue
      const mist = this.look[o + 2]
      this.look[o + 1] -= dt * (mist ? 1.5 : 1.25)
      const drag = Math.exp(-dt * (mist ? 2.6 : 0.5))
      for (let k = 0; k < 3; k++) this.vel[o + k] *= drag
      this.vel[o + 1] -= (mist ? 1.6 : 9.2) * dt
      for (let k = 0; k < 3; k++) this.pos[o + k] += this.vel[o + k] * dt
    }
    for (const name of ['aPos', 'aVel', 'aLook']) this.geo.attributes[name].needsUpdate = true
  }
}
