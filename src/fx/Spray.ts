import * as THREE from 'three'
import { shared } from '../world/light'
import { noiseMapGLSL } from '../world/noise'

const COUNT = 3600

/** Water thrown up by the board: streaking droplets, with a little mist among them. */
export class Spray {
  private from = new Float32Array(COUNT * 4).fill(-99) // where it was thrown from, and when
  private vel = new Float32Array(COUNT * 4) // how fast, and whether it is mist
  private size = new Float32Array(COUNT)
  private next = 0
  private first = 0 // the first not yet sent to the graphics card
  private clock = { value: 0 }
  private geo = new THREE.InstancedBufferGeometry()

  constructor(parent: THREE.Object3D) {
    const g = this.geo
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.instanceCount = COUNT
    g.setAttribute('aFrom', new THREE.InstancedBufferAttribute(this.from, 4))
    g.setAttribute('aVel', new THREE.InstancedBufferAttribute(this.vel, 4))
    g.setAttribute('aSize', new THREE.InstancedBufferAttribute(this.size, 1))
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { ...shared, uNow: this.clock },
        vertexShader: /* glsl */ `
          attribute vec4 aFrom; attribute vec4 aVel; attribute float aSize; uniform float uNow; varying vec2 vQ; varying vec3 vLook; varying float vSeed;
          void main() {
            // Thrown water follows a path known from the start, so each drop is worked out here and never touched again.
            float mist = aVel.w, t = uNow - aFrom.w, life = 1.0 - t * mix(1.25, 1.5, mist), k = mix(0.5, 2.6, mist), g = mix(9.2, 1.6, mist), e = exp(-k * t);
            vec3 fall = vec3(0.0, g / k, 0.0), v0 = aVel.xyz + fall, aNow = v0 * e - fall, aPos = aFrom.xyz + v0 * (1.0 - e) / k - fall * t;
            vec3 aLook = vec3(aSize, life, mist);
            vec4 c = viewMatrix * vec4(aPos, 1.0); vec2 v = (viewMatrix * vec4(aNow, 0.0)).xy;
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
    const { from, vel } = this
    const o = i * 4
    from[o] = x + r() * 0.12
    from[o + 1] = y + Math.random() * 0.04
    from[o + 2] = z + r() * 0.12
    from[o + 3] = this.clock.value
    const k = 0.55 + Math.random() * 0.75
    const mist = Math.random() < 0.1 ? 1 : 0
    vel[o] = vx * k + r()
    vel[o + 1] = vy * k + r() * 0.5
    vel[o + 2] = vz * k + r()
    vel[o + 3] = mist
    this.size[i] = mist ? 0.03 + Math.random() * 0.06 : 0.003 + 0.008 * Math.random() ** 3
  }

  /** Sends on only what is new since the last frame. */
  update(dt: number) {
    this.clock.value += dt
    const { first, next } = this
    if (first === next) return
    for (const a of Object.values(this.geo.attributes) as THREE.BufferAttribute[]) {
      if (!(a as THREE.InstancedBufferAttribute).isInstancedBufferAttribute) continue
      a.clearUpdateRanges()
      if (next > first) a.addUpdateRange(first * a.itemSize, (next - first) * a.itemSize)
      else a.addUpdateRange(first * a.itemSize, (COUNT - first) * a.itemSize), a.addUpdateRange(0, next * a.itemSize)
      a.needsUpdate = true
    }
    this.first = next
  }
}
