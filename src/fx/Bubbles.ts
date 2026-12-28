import * as THREE from 'three'
import type { SurfEvent, SurfPhysics } from '../surf/SurfPhysics'
import type { Tumble } from '../surf/Tumble'
import { shared } from '../world/light'

const COUNT = 1400
const MOTES = 700

/** Air under water: streams off his hands and board, wobbling up to the surface. And the specks that hang in any real sea. */
export class Bubbles {
  readonly group = new THREE.Group()
  private at = new Float32Array(COUNT * 4) // position, size
  private drift = new Float32Array(COUNT * 4) // velocity, life
  private geo = quads(COUNT)
  private next = 0
  private debt = 0
  private clock = { value: 0 }

  constructor(parent: THREE.Object3D) {
    this.geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(this.at, 4))
    const bubbles = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      uniforms: { ...shared, uClock: this.clock },
      vertexShader: /* glsl */ `
        attribute vec4 aAt; uniform float uClock; varying vec2 vQ;
        void main() {
          float id = float(gl_InstanceID), k = 40.0 / (6.0 + aAt.w * 900.0);
          vec3 p = aAt.xyz + vec3(sin(uClock * k + id), 0.0, cos(uClock * k * 0.9 + id * 1.7)) * (0.008 + aAt.w * 1.1);
          vec4 mv = viewMatrix * vec4(p, 1.0); vQ = position.xy;
          // Big ones flatten and wobble like little domes.
          float flat1 = 1.0 - smoothstep(0.004, 0.014, aAt.w) * (0.35 + 0.12 * sin(uClock * 17.0 + id));
          mv.xy += position.xy * aAt.w * vec2(1.0 + (1.0 - flat1) * 0.5, flat1);
          gl_Position = aAt.w > 0.0 && mv.z < -0.25 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vQ; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform samplerCube uSky; uniform vec3 uSunDir;
        void main() {
          float r2 = dot(vQ, vQ); if (r2 > 1.0) discard;
          vec3 n = vec3(vQ, sqrt(1.0 - r2)), up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz, sun = (viewMatrix * vec4(normalize(vec3(uSunDir.x, 0.8, uSunDir.z)), 0.0)).xyz;
          // Silver from total reflection near the rim; you see through the middle.
          float rim = smoothstep(0.35, 0.95, r2);
          if (rim < 0.25 && fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) > 0.22 + rim) discard;
          vec3 col = mix(vec3(0.05, 0.25, 0.27), uSkyCol * 1.7, smoothstep(-0.5, 0.9, dot(n, up))) + uSunCol * (pow(max(dot(n, sun), 0.0), 22.0) * 1.4 + 0.10 * rim);
          gl_FragColor = vec4(col, 1.0);
        }`,
    }))
    const motes = quads(MOTES)
    const seed = new Float32Array(MOTES * 4).map(() => Math.random())
    motes.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4))
    const specks = new THREE.Mesh(motes, new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { ...shared, uClock: this.clock },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed; uniform float uClock; varying vec2 vQ; varying float vA;
        void main() {
          // One box of specks, repeated round the lens for ever.
          vec3 drift = vec3(0.10, -0.03, 0.16) * uClock + 0.10 * sin(uClock * 0.7 + aSeed.yzx * 6.28), box = vec3(7.0, 5.0, 7.0);
          vec3 p = cameraPosition + (fract(aSeed.xyz + (drift - cameraPosition) / box) - 0.5) * box;
          vec4 mv = viewMatrix * vec4(p, 1.0); float d = -mv.z; vQ = position.xy;
          vA = smoothstep(0.3, 0.8, d) * smoothstep(3.6, 1.6, d) * (0.25 + 0.75 * aSeed.w);
          mv.xy += position.xy * (0.0012 + 0.0030 * aSeed.w * aSeed.w);
          gl_Position = d > 0.3 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: 'varying vec2 vQ; varying float vA; uniform vec3 uSkyCol; void main() { gl_FragColor = vec4(uSkyCol * vec3(1.1, 1.5, 1.4), vA * 0.45 * smoothstep(1.0, 0.2, length(vQ))); }',
    }))
    for (const m of [bubbles, specks]) {
      m.frustumCulled = false
      this.group.add(m)
    }
    this.group.visible = false // nothing to see until he is under
    parent.add(this.group)
  }

  private emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number) {
    const i = this.next * 4
    this.next = (this.next + 1) % COUNT
    const r = () => (Math.random() + Math.random() - 1) * spread
    this.at.set([x + r(), y + r() * 0.6, z + r(), 0.0012 + 0.0115 * Math.random() ** 4], i)
    this.drift.set([vx + r() * 2.2, vy + r() * 1.4, vz + r() * 2.2, 1.2 + Math.random() * 2.6], i)
  }

  event(e: SurfEvent, surf: SurfPhysics) {
    if (e.type === 'dive') for (let i = 0; i < 420; i++) {
      const along = Math.random() * 1.9 - 0.7
      this.emit(surf.x + Math.sin(surf.heading) * along, surf.y - 0.1 - Math.random() * 0.5, surf.z + Math.cos(surf.heading) * along, surf.vx * 0.6, -0.9, surf.vz * 0.6, 0.32)
    }
    if (e.type === 'wipeout') for (let i = 0; i < 900; i++) this.emit(surf.x, surf.y - Math.random() * 1.1, surf.z, surf.vx * 0.3, -1.2, surf.vz * 0.3, 0.8)
  }

  update(dt: number, time: number, surf: SurfPhysics, tumble: Tumble, seen: boolean) {
    this.clock.value = time
    this.group.visible = seen
    const fx = Math.sin(surf.heading)
    const fz = Math.cos(surf.heading)
    const thrown = surf.mode === 'wipeout'
    this.debt = Math.min(this.debt + dt * (surf.under > 0.2 ? (thrown ? 420 : 130) : 0), 80)
    for (; this.debt > 1; this.debt--) {
      if (thrown) {
        const { at } = Math.random() < 0.6 ? tumble.rider : tumble.board
        this.emit(at.x, at.y, at.z, 0, 0.1, 0, 0.45)
      } else if (Math.random() < 0.45) this.emit(surf.x + fx * 0.62, surf.y + 0.25, surf.z + fz * 0.62, surf.vx * 0.6, 0.3, surf.vz * 0.6, 0.05) // his breath
      else {
        const s = Math.random() < 0.5 ? 1 : -1
        const along = Math.random() * 1.6 - 0.9
        this.emit(surf.x + fx * along + fz * s * 0.24, surf.y + 0.02, surf.z + fz * along - fx * s * 0.24, surf.vx * 0.5, 0.05, surf.vz * 0.5, 0.06)
      }
    }
    const slow = Math.exp(-dt * 3.2)
    for (let i = 0; i < COUNT; i++) {
      const o = i * 4
      if (this.at[o + 3] <= 0) continue
      this.drift[o + 3] -= dt
      const rise = 0.09 + 22 * this.at[o + 3]
      for (const k of [0, 2]) this.drift[o + k] *= slow
      this.drift[o + 1] = rise + (this.drift[o + 1] - rise) * slow
      for (let k = 0; k < 3; k++) this.at[o + k] += this.drift[o + k] * dt
      if (this.drift[o + 3] < 0 || this.at[o + 1] > surf.y + surf.under + 0.6) this.at[o + 3] = 0
    }
    this.geo.attributes.aAt.needsUpdate = true
  }
}

function quads(count: number) {
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3))
  g.setIndex([0, 1, 2, 0, 2, 3])
  g.instanceCount = count
  return g
}
