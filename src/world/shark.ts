import * as THREE from 'three'
import { FIN, type Shark } from '../surf/Sharks'

export const MAX_SHARKS = 4

/** The sharks themselves: a fin above water, the whole animal below it. They swim in the vertex shader, one draw call for all. */
export class SharkView {
  private mesh: THREE.InstancedMesh
  private swims = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SHARKS * 2), 2)
  private place = new THREE.Object3D()

  constructor(parent: THREE.Object3D, model: THREE.Object3D) {
    let from: THREE.Mesh | undefined
    model.updateMatrixWorld(true)
    model.traverse((o) => void ((o as THREE.Mesh).isMesh && (from = o as THREE.Mesh)))
    if (!from) throw new Error('No shark in the file')
    const geometry = from.geometry.clone()
    // The file stores small whole numbers. They are turned into metres here, so the bending below can think in metres.
    for (const name of ['position', 'normal']) {
      const a = geometry.getAttribute(name)
      const out = new Float32Array(a.count * 3)
      for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3)
      geometry.setAttribute(name, new THREE.BufferAttribute(out, 3))
    }
    geometry.applyMatrix4(from.matrixWorld)
    geometry.setAttribute('swim', this.swims)
    const { map } = from.material as THREE.MeshStandardMaterial
    // Wet skin.
    const material = new THREE.MeshPhysicalMaterial({ map, color: '#a9b0b3', roughness: 0.42, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.25 })
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = 'attribute vec2 swim;\n' + shader.vertexShader
        .replace('#include <beginnormal_vertex>', /* glsl */ `#include <beginnormal_vertex>
          // A wave runs down the body and grows towards the tail. On top of that he bends the way he turns.
          float along = clamp((1.85 - position.z) / 3.7, 0.0, 1.0), beat = swim.x - along * 4.2, reach = 0.03 + 0.24 * along * along, behind = along - 0.35;
          float sway = reach * sin(beat) + swim.y * 0.5 * behind * abs(behind);
          float lean = (0.48 * along * sin(beat) - 4.2 * reach * cos(beat) + swim.y * abs(behind)) / -3.7;
          objectNormal = normalize(vec3(objectNormal.x, objectNormal.y, objectNormal.z - lean * objectNormal.x));`)
        .replace('#include <begin_vertex>', '#include <begin_vertex>\n transformed.x += sway;')
    }
    this.mesh = new THREE.InstancedMesh(geometry, material, MAX_SHARKS)
    this.mesh.frustumCulled = false
    this.mesh.count = 0
    parent.add(this.mesh)
  }

  /** `below` is true while the lens is under water. From above, only what breaks the surface can be seen. */
  update(all: Shark[], below: boolean) {
    const { mesh, place, swims } = this
    let n = 0
    for (const s of all) {
      if (n === MAX_SHARKS) break
      if (!below && s.depth > FIN + 0.1) continue
      place.position.set(s.x, s.y, s.z)
      place.rotation.set(-s.pitch, s.heading, -s.bend * 0.35, 'YXZ')
      place.updateMatrix()
      mesh.setMatrixAt(n, place.matrix)
      swims.setXY(n, s.swim, s.bend)
      n++
    }
    mesh.count = n
    mesh.instanceMatrix.needsUpdate = swims.needsUpdate = true
  }
}
