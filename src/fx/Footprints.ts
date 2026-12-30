import * as THREE from 'three'
import { sandHeight } from '../ocean/seabed'

const MANY = 90
/** On wet sand near the water they fill in again after a while. */
const LAST = 40

/** Where he has trodden: a dent for each step, with a rim of pushed-up sand on the side away from the sun. */
export class Footprints {
  private mesh: THREE.InstancedMesh
  private ages: THREE.InstancedBufferAttribute
  private born = new Float32Array(MANY).fill(-99)
  private next = 0
  private step = 0
  private place = new THREE.Object3D()

  constructor(parent: THREE.Object3D) {
    const flat = new THREE.PlaneGeometry(0.15, 0.32).rotateX(-Math.PI / 2)
    this.ages = new THREE.InstancedBufferAttribute(new Float32Array(MANY), 1)
    flat.setAttribute('fresh', this.ages)
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
      vertexShader: /* glsl */ `attribute float fresh; varying vec2 vUv; varying float vFresh;
        void main() { vUv = uv; vFresh = fresh; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying vec2 vUv; varying float vFresh;
        float blob(vec2 p, vec2 at, vec2 r) { return 1.0 - smoothstep(0.55, 1.15, length((p - at) / r)); }
        float sole(vec2 p) {
          float d = max(blob(p, vec2(0.0, -0.105), vec2(0.036, 0.042)), blob(p, vec2(0.004, 0.052), vec2(0.049, 0.043)));
          d = max(d, blob(p, vec2(0.016, -0.03), vec2(0.024, 0.075)) * 0.7);
          d = max(d, blob(p, vec2(-0.03, 0.118), vec2(0.017, 0.021)));
          for (int i = 0; i < 4; i++) { float k = float(i); d = max(d, blob(p, vec2(-0.004 + k * 0.0155, 0.12 - k * k * 0.0032 - k * 0.001), vec2(0.0095, 0.012))); }
          return d;
        }
        void main() {
          vec2 p = (vUv - 0.5) * vec2(0.15, 0.32);
          float dent = sole(p), lit = sole(p + vec2(0.006, -0.009));
          float dark = dent * 0.42 + max(dent - lit, 0.0) * 0.25, rim = max(lit - dent, 0.0) * 0.35;
          float a = max(dark, rim) * vFresh;
          if (a < 0.01) discard;
          gl_FragColor = vec4(mix(vec3(0.16, 0.11, 0.07), vec3(1.0, 0.86, 0.66), rim / max(dark + rim, 1e-3)), a);
        }`,
    })
    this.mesh = new THREE.InstancedMesh(flat, material, MANY)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    parent.add(this.mesh)
  }

  /** `gait` counts strides. Returns true at the moment a foot comes down. */
  update(time: number, x: number, z: number, heading: number, gait: number, walking: boolean, dry: boolean) {
    const now = Math.floor(gait * 2)
    const trod = walking && now !== this.step
    if (trod && dry) {
      const side = now % 2 ? -1 : 1
      const ahead = 0.3
      const px = x + Math.sin(heading) * ahead + Math.cos(heading) * side * 0.085
      const pz = z + Math.cos(heading) * ahead - Math.sin(heading) * side * 0.085
      const { place } = this
      const e = 0.12
      const n = new THREE.Vector3(sandHeight(px - e, pz) - sandHeight(px + e, pz), 2 * e, sandHeight(px, pz - e) - sandHeight(px, pz + e)).normalize()
      place.position.set(px, sandHeight(px, pz) + 0.006, pz)
      place.quaternion.setFromUnitVectors(place.up, n).multiply(new THREE.Quaternion().setFromAxisAngle(place.up, heading + Math.PI - side * 0.12))
      place.scale.set(side, 1, 1)
      place.updateMatrix()
      this.mesh.setMatrixAt(this.next, place.matrix)
      this.mesh.instanceMatrix.needsUpdate = true
      this.born[this.next] = time
      this.next = (this.next + 1) % MANY
      this.mesh.count = Math.max(this.mesh.count, this.next || MANY)
    }
    this.step = now
    if (this.mesh.count) {
      for (let i = 0; i < this.mesh.count; i++) this.ages.setX(i, Math.max(0, Math.min(1, (LAST - time + this.born[i]) / 8)))
      this.ages.needsUpdate = true
    }
    return trod
  }
}
