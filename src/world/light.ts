import * as THREE from 'three'
import { uNoise } from './noise'

/** One low sun, measured from the sky photograph and shared by everything. It sits out to sea, so waves are lit from behind. */
export const SUN = new THREE.Vector3(0.5, 0.2118, -0.78).normalize()
export const SUN_COLOR = new THREE.Color(1, 0.88, 0.6)
export const SUN_STRENGTH = 9

export const shared = {
  uNoise,
  uSky: { value: null as THREE.CubeTexture | null }, // set by makeSky()
  uSunDir: { value: SUN },
  uSunCol: { value: new THREE.Vector3(SUN_COLOR.r, SUN_COLOR.g, SUN_COLOR.b).multiplyScalar(SUN_STRENGTH / Math.PI) },
  uSkyCol: { value: new THREE.Vector3(0.42, 0.48, 0.6) },
  uGroundCol: { value: new THREE.Vector3(0.3, 0.3, 0.26) },
}
