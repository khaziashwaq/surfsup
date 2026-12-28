import * as THREE from 'three'
import { angleTo, clamp, damp, lerp, smoothstep } from '../core/math.ts'
import { Slice } from '../ocean/lip.ts'
import type { OceanField } from '../ocean/OceanField'
import type { Rider } from '../surf/Rider'
import type { SurfPhysics } from '../surf/SurfPhysics'

const ROOM = 0.25 // from the middle of his arm
const LIMBS = [['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['RightArm', 'RightForeArm'], ['RightForeArm', 'RightHand']]
const ALONG = 1.5 // the way down the line, turned from straight at the beach

/**
 * Seeing through his eyes. The lens is carried by his real head, so it drops when his knees give and tips when he
 * leans; but like anyone's gaze it stays steadier than the head does, or it would make you seasick.
 */
export class Eyes {
  /** From the joint his head turns on to between his eyes, as the lens sees it: forward is -z. */
  readonly brow = new THREE.Vector3(0, 0.09, -0.12)
  on = false
  private offset = new THREE.Vector3() // from the board
  private at = new THREE.Vector3()
  private swing = new THREE.Euler()
  private heading = 0
  private pitch = 0
  private roll = 0
  /** The lip is passing over his eyes. */
  wet = false
  private wave = new Slice()
  /** How far he has ducked out of the lip's way. His body goes with it. */
  readonly dodge = new THREE.Vector3()
  private tube = 0
  private lean = new THREE.Vector3()
  private push = new THREE.Vector3()
  private limb = new THREE.Line3()
  private near = new THREE.Vector3()

  update(camera: THREE.PerspectiveCamera, dt: number, time: number, sea: OceanField, surf: SurfPhysics, rider: Rider, side: 1 | -1, glance: { yaw: number; pitch: number }) {
    const up = surf.mode === 'stand' ? smoothstep(0.45, 1.1, surf.modeTime) : 0
    // Down the line he is riding, a little ahead of where the board points.
    const line = angleTo(surf.heading, side * ALONG)
    const heading = surf.heading + up * (0.62 * clamp(line, -1.2, 1.2) + 0.1 * surf.turn)
    this.tube = lerp(this.tube, surf.inBarrel ? 1 : 0, damp(3, dt))
    // Eyes on his hands and the board until he is up, then on the wave; inside it, up at the roof and the way out.
    const pitch = lerp(lerp(-0.45, -0.42, up), -0.12, this.tube)
    const roll = up * surf.turn * 0.15

    const head = rider.where('Head').at
    this.at.set(head.x - surf.x, head.y - surf.y, head.z - surf.z)
    const cut = !this.on
    this.on = true
    this.offset.lerp(this.at, cut ? 1 : damp(16, dt))
    this.heading += angleTo(this.heading, heading) * (cut ? 1 : damp(6, dt))
    this.pitch = lerp(this.pitch, pitch, cut ? 1 : damp(4, dt))
    this.roll = lerp(this.roll, roll, cut ? 1 : damp(5, dt))

    // Looking round swings the eyes about the neck, which keeps it out of sight behind them.
    const nod = clamp(this.pitch - glance.pitch, -1.2, 1.2)
    camera.rotation.set(nod, this.heading + Math.PI + glance.yaw, this.roll, 'YXZ')
    this.swing.copy(camera.rotation).x *= 0.6
    const p = camera.position.copy(this.brow).applyEuler(this.swing).add(this.offset)
    p.x += surf.x
    p.y += surf.y
    p.z += surf.z
    // He tips his head clear of his own raised shoulder.
    this.push.setScalar(0)
    for (const [from, to] of LIMBS) {
      this.limb.start.copy(rider.where(from).at as THREE.Vector3)
      this.limb.end.copy(rider.where(to).at as THREE.Vector3)
      this.near.copy(p).add(this.push)
      const off = this.near.sub(this.limb.closestPointToPoint(this.near, true, this.at))
      const far = off.length()
      if (far < ROOM) this.push.addScaledVector(off, (ROOM - far) / Math.max(far, 0.03))
    }
    p.add(this.lean.lerp(this.push, cut ? 1 : damp(16, dt)))
    // He ducks under the lip as it comes over, or keeps his eyes above the water.
    this.wave.cut(sea, p.x, p.z, time)
    const { dodge } = this
    if (cut) dodge.setScalar(0)
    const open = this.wave.way(p.z, p.y) ?? p
    dodge.y = lerp(dodge.y, open.y - p.y, damp(18, dt))
    dodge.z = lerp(dodge.z, open.z - p.z, damp(18, dt))
    p.y += dodge.y
    p.z += dodge.z
    this.wet = this.wave.wet(p.z, p.y) || this.wave.gap(p.z, p.y) < 0.12
    if (!this.wave.cuts) p.y = Math.max(p.y, sea.height(p.x, p.z) + 0.16)

    // Opens wide as he is let in, then settles. Upright screens need more height to see any width.
    const fov = 77 + 7 * smoothstep(4, 10, surf.speed) + 9 * this.tube + 30 * clamp(1.2 - camera.aspect, 0, 0.7)
    camera.fov = cut ? fov + 16 : lerp(camera.fov, fov, damp(3, dt))
    camera.near = 0.06 // his own arms pass close
    camera.updateProjectionMatrix()
  }
}
