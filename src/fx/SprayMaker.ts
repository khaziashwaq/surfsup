import type * as THREE from 'three'
import type { SurfEvent, SurfPhysics } from '../surf/SurfPhysics'
import type { Rider } from '../surf/Rider'
import { Bubbles } from './Bubbles'
import { Spray } from './Spray'

/** Decides where the board and the surfer throw water about. */
export class SprayMaker {
  private spray: Spray
  private bubbles: Bubbles
  private debt = 0

  constructor(parent: THREE.Object3D) {
    this.spray = new Spray(parent)
    this.bubbles = new Bubbles(parent)
  }

  event(e: SurfEvent, surf: SurfPhysics) {
    this.bubbles.event(e, surf)
    // Hit by the wave, he is in the spray at once. Thrown off, he makes his own when he lands.
    if (e.type === 'wipeout' && surf.fall === 'foam') for (let i = 0; i < 260; i++) this.spray.emit(surf.x, surf.y + 0.2, surf.z, surf.vx * 0.4, 3, surf.vz * 0.5, 2.6)
    if (e.type === 'leap') for (let i = 0; i < 150; i++) this.spray.emit(surf.x, surf.y + 0.05, surf.z, surf.vx * 0.4, 1.6, surf.vz * 0.4, 1.5)
    if (e.type === 'launch') for (let i = 0; i < 90; i++) this.spray.emit(surf.x, surf.y + 0.03, surf.z, surf.vx * 0.75, 2.2, surf.vz * 0.75, 1.1)
    if (e.type === 'land') {
      // The flat of the board drives water out from under both rails.
      const n = Math.min(320, 60 + 55 * e.hard)
      for (let i = 0; i < n; i++) {
        const s = Math.random() < 0.5 ? 1 : -1
        const along = Math.random() * 1.7 - 0.95
        const fx = Math.sin(surf.heading)
        const fz = Math.cos(surf.heading)
        const out = (0.5 + 0.9 * Math.random()) * (0.6 + 0.45 * e.hard)
        this.spray.emit(surf.x + fx * along + fz * s * 0.24, surf.y + 0.03, surf.z + fz * along - fx * s * 0.24, surf.vx * 0.55 + fz * s * out, 0.5 + 0.42 * e.hard * Math.random(), surf.vz * 0.55 - fx * s * out, 0.6)
      }
    }
    if (e.type === 'dive') for (let i = 0; i < 70; i++) this.spray.emit(surf.x, surf.y + 0.05, surf.z, surf.vx * 0.5, 0.9, surf.vz * 0.5, 0.8)
  }

  /** A foot coming down in shallow water. */
  footfall(surf: SurfPhysics) {
    if (surf.bottom < 0.03) return
    const n = Math.min(60, 14 * surf.speed)
    const hard = surf.speed / 5
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2
      const out = (0.4 + 1.1 * Math.random()) * hard
      const x = surf.x + Math.sin(surf.heading) * 0.3 + Math.cos(a) * 0.12
      const z = surf.z + Math.cos(surf.heading) * 0.3 + Math.sin(a) * 0.12
      this.spray.emit(x, surf.sea.height(x, z) + 0.03, z, surf.vx * 0.6 + Math.cos(a) * out, (0.5 + 2 * Math.random() ** 2) * hard, surf.vz * 0.6 + Math.sin(a) * out, 0.35)
    }
  }

  update(dt: number, time: number, surf: SurfPhysics, rider: Rider, below: boolean) {
    if (surf.mode === 'stand' && !surf.aloft) this.rail(dt, surf)
    else if (surf.mode === 'wipeout') this.thrash(dt, surf, rider)
    else this.debt = 0
    this.spray.update(dt)
    this.bubbles.update(dt, time, surf, rider, below)
  }

  private rail(dt: number, surf: SurfPhysics) {
    const fx = Math.sin(surf.heading)
    const fz = Math.cos(surf.heading)
    // The rail that is dug into the face peels up a sheet of water; hard turns throw a fan off the tail.
    const rail = fx > 0 ? 1 : -1
    const turn = Math.abs(surf.turn)
    this.debt = Math.min(this.debt + dt * surf.speed * (40 + 130 * turn), 140)
    for (; this.debt > 1; this.debt--) {
      const fan = Math.random() < turn * 1.2
      const along = fan ? -0.95 : 0.35 - Math.random() * 1.3
      const s = fan ? -Math.sign(surf.turn) : rail
      const x = surf.x + fx * along + fz * s * 0.27
      const z = surf.z + fz * along - fx * s * 0.27
      const out = fan ? 1.6 + 2.6 * turn : 0.9
      const up = fan ? 1.6 + 2.4 * turn : 0.5 + 0.13 * surf.speed
      this.spray.emit(x, surf.sea.height(x, z) + 0.02, z, surf.vx * 0.45 + fz * s * out, up, surf.vz * 0.6 - fx * s * out, fan ? 0.9 : 0.45)
    }
  }

  /** Whatever breaks the surface while he is rolled about kicks up water. */
  private thrash(dt: number, surf: SurfPhysics, rider: Rider) {
    // Each part that slaps down throws up a crown of its own, as big as it is and as hard as it hit.
    for (const s of rider.splashes) {
      const n = Math.min(260, s.speed * s.speed * s.size * 95)
      const top = surf.sea.height(s.x, s.z)
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2
        const out = s.speed * (0.15 + 0.3 * Math.random())
        this.spray.emit(s.x + Math.cos(a) * s.size * 1.4, top + 0.04, s.z + Math.sin(a) * s.size * 1.4, surf.vx * 0.3 + Math.cos(a) * out, s.speed * (0.3 + 0.75 * Math.random() ** 2), surf.vz * 0.3 + Math.sin(a) * out, 0.5)
      }
    }
    this.debt = Math.min(this.debt + dt * 130 * surf.sea.turbulence(surf.x, surf.z), 40)
    for (; this.debt > 1; this.debt--) {
      const { at } = Math.random() < 0.5 ? rider.hips : rider.board
      const top = surf.sea.height(at.x, at.z)
      if (Math.abs(top - at.y) < 0.6) this.spray.emit(at.x, top + 0.05, at.z, 0, 1.8, 2, 1.5)
    }
  }
}
