import * as THREE from 'three'
import { beachGrass, boulders, driftwood } from './beach'
import { makeForest } from './forest'
import { makeGround, type GroundMaps } from './land'
import { makePalms } from './palms'
import { Reef } from './reef'
import { makeShade } from './shade'

export type NatureFiles = { ground: GroundMaps; trees: THREE.Texture; tilt: THREE.Texture; bark: THREE.Texture; rocks: THREE.Group; wood: THREE.Group[]; coral: THREE.Group }

/** The whole island, from the wet sand to the peaks. */
export function makeNature(gl: THREE.WebGLRenderer, scene: THREE.Object3D, files: NatureFiles, amount: { land: number; trees: number; palms: number; tufts: number }) {
  const palms = makePalms(scene, files.bark, amount.palms, amount.land === 1)
  const wood = driftwood(scene, files.wood, files.ground.light)
  const grass = beachGrass(scene, amount.tufts)
  const rocks = boulders(scene, files.rocks, files.ground.light)
  const land = new THREE.Group() // what is big enough to show in the water
  scene.add(land)
  makeGround(land, files.ground, amount.land, makeShade(gl, [...palms, ...wood, ...rocks, grass]))
  makeForest(land, files.trees, files.tilt, files.ground.light, amount.trees)
  return { land, reef: new Reef(scene, files.rocks, files.coral, files.ground.light, amount.land) }
}
