import type * as THREE from 'three'

/** Title screen: he stands small to the right of the title, low sun on him, the island behind. */
export function titleShot(camera: THREE.PerspectiveCamera, time: number, at: THREE.Vector3) {
  const portrait = camera.aspect < 1
  const drift = Math.sin(time * 0.11)
  if (portrait) camera.position.set(at.x + 0.4 - drift * 0.6, at.y + 1.7, at.z - 10)
  else camera.position.set(at.x + 2.6 - drift * 0.9, at.y + 1.7, at.z - 9.5)
  camera.lookAt(at.x + (portrait ? 0 : 2.2), at.y + (portrait ? -1.5 : 2.0), at.z)
  camera.fov = portrait ? 54 : 45
  camera.updateProjectionMatrix()
}
