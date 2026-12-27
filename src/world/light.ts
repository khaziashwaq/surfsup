import * as THREE from 'three'
import { LOOK } from './looks'
import { uNoise } from './noise'

/** One low sun, shared by everything. It sits out to sea, so waves are lit from behind. */
export const SUN = new THREE.Vector3(...LOOK.sun).normalize()
export const SUN_COLOR = new THREE.Color(...LOOK.tint)
export const SUN_STRENGTH = LOOK.power

export const shared = {
  uNoise,
  uSky: { value: null as THREE.CubeTexture | null }, // set by Sky
  uSunDir: { value: SUN },
  uSunCol: { value: new THREE.Vector3(SUN_COLOR.r, SUN_COLOR.g, SUN_COLOR.b).multiplyScalar(SUN_STRENGTH / Math.PI) },
  uSkyCol: { value: new THREE.Vector3(...LOOK.sky) },
  uGroundCol: { value: new THREE.Vector3(0.3, 0.3, 0.26) },
}
