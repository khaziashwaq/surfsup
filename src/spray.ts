import * as THREE from 'three'

const COUNT = 1400

export class Spray {
  private pos = new Float32Array(COUNT * 3)
  private vel = new Float32Array(COUNT * 3)
  private life = new Float32Array(COUNT)
  private next = 0
  private geo = new THREE.BufferGeometry()

  constructor(scene: THREE.Scene) {
    this.pos.fill(-999)
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3))
    this.geo.setAttribute('life', new THREE.BufferAttribute(this.life, 1))
    const points = new THREE.Points(
      this.geo,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { uScale: { value: 1 } },
        vertexShader: `attribute float life; varying float vLife; uniform float uScale;
          void main() { vLife = life; vec4 p = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = min(90.0, uScale * (0.018 + 0.075 * (1.0 - life)) / -p.z); gl_Position = projectionMatrix * p; }`,
        fragmentShader: `varying float vLife; void main() { float r = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(1.55, 1.45, 1.32, smoothstep(0.5, 0.15, r) * min(vLife * 1.5, 0.75)); }`,
      }),
    )
    points.frustumCulled = false
    points.onBeforeRender = (r, _s, cam) => {
      const h = r.getDrawingBufferSize(new THREE.Vector2()).y
      ;(points.material as THREE.ShaderMaterial).uniforms.uScale.value = h * (cam as THREE.PerspectiveCamera).projectionMatrix.elements[5]
    }
    scene.add(points)
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number) {
    const i = this.next
    this.next = (i + 1) % COUNT
    const r = () => (Math.random() - 0.5) * 2 * spread
    this.pos.set([x + r() * 0.15, y + r() * 0.05, z + r() * 0.15], i * 3)
    this.vel.set([vx + r(), vy + r() * 0.6, vz + r()], i * 3)
    this.life[i] = 1
  }

  update(dt: number) {
    for (let i = 0; i < COUNT; i++) {
      if (this.life[i] <= 0) continue
      this.life[i] -= dt * 1.1
      if (this.life[i] <= 0) {
        this.pos[i * 3 + 1] = -999
        continue
      }
      this.vel[i * 3 + 1] -= 7 * dt
      for (let k = 0; k < 3; k++) this.pos[i * 3 + k] += this.vel[i * 3 + k] * dt
    }
    this.geo.attributes.position.needsUpdate = true
    this.geo.attributes.life.needsUpdate = true
  }
}
