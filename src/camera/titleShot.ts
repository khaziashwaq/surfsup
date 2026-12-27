import type * as THREE from 'three'

/** Title screen: he stands to the right of the title, with the break behind him. */
export function titleShot(camera: THREE.PerspectiveCamera, time: number, at: THREE.Vector3) {
  const portrait = camera.aspect < 1
  const drift = Math.sin(time * 0.11)
  if (portrait) camera.position.set(at.x - 0.2 + drift * 0.3, at.y + 1.25, at.z + 4.6)
  else camera.position.set(at.x - 1.25 + drift * 0.45, at.y + 1.35, at.z + 3.5)
  camera.lookAt(at.x + (portrait ? 0 : -1.0), at.y + (portrait ? 0.75 : 1.12), at.z)
  camera.fov = portrait ? 50 : 42
  camera.updateProjectionMatrix()
}
