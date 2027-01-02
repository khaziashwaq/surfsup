import * as THREE from 'three'
import { angleTo, clamp, damp, lerp, smoothstep } from '../core/math.ts'
import { sandHeight } from '../ocean/seabed.ts'
import type { OceanField } from '../ocean/OceanField'
import type { Rider } from '../surf/Rider'
import type { SurfPhysics } from '../surf/SurfPhysics'
import { Eyes } from './Eyes.ts'

/** While riding: through his eyes, from behind, or from the water beside him. */
export const VIEWS = ['eyes', 'follow', 'channel'] as const
export type View = (typeof VIEWS)[number]
/** Seconds of standing up before the cut to his own eyes: long enough to see him do it. */
export const SEEN = 1.4
/** Every shot from outside keeps at least this far from him, in metres. There is no zoom. */
export const WIDE = 9
type Shot = { offset: THREE.Vector3; look: THREE.Vector3; rate: number; fov: number }

/**
 * A camera operator. Each moment of surfing has a shot; the camera swings round the surfer from one to
 * the next rather than cutting or passing through him, and the mouse can pull it away at any time.
 */
export class FollowCamera {
  view: View = 'eyes'
  readonly eyes = new Eyes()
  private side: 1 | -1 = 1 // which way the open face runs
  private angle = 0 // where the camera is around him
  private reach = 4
  private rise = 1.4
  private look = new THREE.Vector3(0, 0.8, -8)
  yaw = 0 // added by the mouse
  pitch = 0
  private idle = 9
  private barrel = 0
  private shake = 0
  private y = 0 // his height, without the bumps
  private lift = 0 // held above the water
  private roll = 0
  private sink = 0 // 1 when the lens has followed him under
  private shot: Shot = { offset: new THREE.Vector3(), look: new THREE.Vector3(), rate: 3, fov: 52 }

  /** Straight to the opening shot, with no swing. */
  cut(surf: SurfPhysics) {
    this.yaw = this.pitch = this.lift = this.sink = 0
    this.eyes.on = false
    this.y = surf.y
    const s = this.frame(surf, 0, 0)
    this.angle = Math.atan2(s.offset.x, s.offset.z)
    this.reach = Math.hypot(s.offset.x, s.offset.z)
    this.rise = s.offset.y
    this.look.copy(s.look)
  }

  /** Out of his head: straight to the wide shot, as swinging out would pass close by him. */
  private stepOut(camera: THREE.PerspectiveCamera, surf: SurfPhysics) {
    this.cuts++
    this.cut(surf)
    this.roll = 0
    camera.fov = this.shot.fov
    camera.near = 0.12
  }

  /** Goes up each time the picture jumps to another lens, so that the film can melt one shot into the next. */
  cuts = 0
  private was: SurfPhysics['mode'] = 'sit'
  private from = new THREE.Vector3()
  private gap = new THREE.Vector3()

  private frame(surf: SurfPhysics, time: number, portrait: number): Shot {
    const { shot, side } = this
    const { mode, wave } = surf
    const fx = Math.sin(surf.heading)
    const fz = Math.cos(surf.heading)
    shot.rate = 3.2
    shot.fov = 52
    if (mode === 'stand' && surf.modeTime < SEEN && this.view === 'eyes') {
      // Getting up: held side on, so that every part of it is seen.
      shot.offset.set(side * 3.0, 1.25, 3.4)
      shot.look.set(-side * 0.3, 0.6, -0.5)
      shot.rate = 5
      shot.fov = 44
    } else if (mode === 'stand') {
      shot.rate = 3.6
      shot.fov = 56 + 16 * smoothstep(4, 9, surf.speed)
      if (this.barrel > 0.25) {
        // Just ahead of him, looking back into the tube with the curtain falling past.
        shot.offset.set(side * 3.6, 0.35, 0.6)
        shot.look.set(-side * 1.4, 0.7, 0.15)
        shot.rate = 5
        shot.fov = 68
      } else if (this.view === 'channel') {
        // Side on, like a photographer in the water: foam chasing on one side, open face on the other.
        shot.offset.set(side * 1.9, 0.9, 4.2)
        shot.look.set(-side * 0.9, 0.95, -0.6)
      } else {
        // Behind him and on the beach side of the wave, looking down the line to where he is going.
        const line = side * 1.18
        const a = line + 0.45 * angleTo(line, Math.atan2(surf.vx, surf.vz)) + surf.turn * 0.12
        // With the lip close behind him, move out to the side so it does not fall across the lens.
        const near = 1 - smoothstep(0, 6.5, wave?.face ?? 99)
        shot.offset.set(-Math.sin(a) * lerp(4.1, 1.9, near), 1.25, -Math.cos(a) * 1.6 + lerp(2.5, 4.6, near))
        const ahead = lerp(3 + 0.35 * surf.speed, 2, near) * (1 - portrait * 0.75)
        shot.look.set(Math.sin(a) * ahead, 0.55, Math.cos(a) * ahead * 0.5 - 0.7)
      }
    } else if (mode === 'done') {
      // Swing round in front of him for the shaka, always from the side where the sun is out of the lens.
      shot.offset.set(1.5 + Math.sin(time * 0.4) * 0.3, 1.5, 3.1)
      shot.look.set(-0.1, 0.72, 0)
      shot.rate = 2.4
      shot.fov = 44
    } else if (mode === 'wipeout') {
      const held = this.sink
      shot.offset.set(-side * 3.4, 2.1, 4.6)
      shot.look.set(0, 0.2, 0)
      shot.rate = lerp(1.8, 5, held)
    } else if (mode === 'climb') {
      shot.offset.set(-side * 2.3, 1.15, 3.1)
      shot.look.set(0, 0.1, 0)
      shot.rate = 2.6
      shot.fov = 48
    } else if (surf.dive > 0) {
      // Under with him, behind his shoulder, looking up at the wave going over against the light.
      // On an upright screen, more squarely behind him, so he stays in the picture.
      const off = 1.5 - portrait * 0.9
      const by = 0.15 - portrait * 0.75
      shot.offset.set(-fx * 2.4 + fz * off, 0.9, -fz * 2.4 - fx * off)
      shot.look.set(fx * 2.6 + fz * by, 0.75, fz * 2.6 - fx * by)
      shot.rate = 6
      shot.fov = 62
    } else if (surf.facing > 0.3 && wave && wave.ahead < 60 && wave.ahead > -3) {
      // Facing the beach with a wave coming: stay in front, so it can be seen rising behind him.
      const near = 1 - smoothstep(8, 30, wave.ahead)
      shot.offset.set(-side * lerp(1.2, 3.0, near), 1.25, 3.6)
      shot.look.set(side * lerp(0.2, 1.1, near), 0.5, lerp(-5, -1.4, near))
      shot.fov = surf.caught ? 46 : 52
    } else if (mode === 'wade') {
      // On foot: low and well back, wider as he runs, with the sea ahead of him.
      const run = smoothstep(1.8, 5, surf.speed)
      shot.offset.set(-fx * 4.5 + fz * 1.3, 1.1 + 0.2 * (1 - run), -fz * 4.5 - fx * 1.3)
      shot.look.set(fx * 5, 0.7, fz * 5)
      shot.rate = 2.8
      shot.fov = 48 + 9 * run
    } else if (this.menace) {
      // Someone has come to look at him. From above and beyond him, turning to keep it in the picture.
      const dx = this.menace.x - surf.x
      const dz = this.menace.z - surf.z
      const d = Math.hypot(dx, dz) || 1
      const { coming } = this.menace
      shot.offset.set((-dx / d) * 8, coming ? 4.6 : 6, (-dz / d) * 8)
      shot.look.set((dx / d) * 2.4, -0.4, (dz / d) * 2.4)
      shot.rate = coming ? 3 : 1.5
      shot.fov = 52
    } else {
      // Exploring: over his shoulder.
      shot.offset.set(-fx * 4.5 + fz * 0.7, 1.65, -fz * 4.5 - fx * 0.7)
      shot.look.set(fx * 7, -0.9, fz * 7) // he sits in the middle of the picture, clear of the words below
    }
    shot.offset.multiplyScalar(Math.max(1, WIDE / shot.offset.length()))
    return shot
  }

  /** The shark he ought to be watching, if there is one. */
  menace: { x: number; z: number; coming: boolean } | undefined

  update(camera: THREE.PerspectiveCamera, dt: number, time: number, sea: OceanField, surf: SurfPhysics, rider: Rider, mouse: { x: number; y: number }) {
    const { mode, wave } = surf
    // After a fall it follows the board again and not him, but slides from one to the other.
    if (this.was === 'wipeout' && mode !== 'wipeout') this.gap.add(new THREE.Vector3(this.from.x - surf.x, 0, this.from.z - surf.z)).clampLength(0, 3)
    this.was = mode
    this.from.set(surf.x, 0, surf.z)
    this.gap.multiplyScalar(1 - damp(2.2, dt))
    const x = surf.x + this.gap.x
    const z = surf.z + this.gap.z
    if (wave && mode === 'prone' && !surf.caught) this.side = wave.side
    if (mode === 'stand' && Math.abs(surf.vx) > 2.5) this.side = surf.vx > 0 ? 1 : -1
    // The barrel shot waits a moment, so brushing past the lip does not swing the camera.
    this.barrel = clamp(this.barrel + (surf.inBarrel ? dt : -dt * 1.5), 0, 0.6)

    this.idle = mouse.x || mouse.y ? 0 : this.idle + dt
    this.yaw = angleTo(0, this.yaw - mouse.x * 0.0032)
    this.pitch = clamp(this.pitch + mouse.y * 0.0026, -0.5, 0.95)
    if (this.idle > 1.6 && (mode === 'stand' || mode === 'prone' || mode === 'done')) {
      this.yaw *= 1 - damp(2, dt)
      this.pitch *= 1 - damp(2, dt)
    }

    // He is seen getting to his feet. From then until the ride is over, you are him.
    if (this.view === 'eyes' && mode === 'stand' && surf.modeTime > SEEN) {
      if (!this.eyes.on) this.cuts++, (this.yaw = this.pitch = 0)
      this.yaw = clamp(this.yaw, -2.5, 2.5)
      return this.eyes.update(camera, dt, time, sea, surf, rider, this.side, this)
    }
    if (this.eyes.on) this.stepOut(camera, surf)

    const portrait = clamp(1.2 - camera.aspect, 0, 0.7)
    const s = this.frame(surf, time, portrait)
    const k = damp(s.rate, dt)
    this.angle += angleTo(this.angle, Math.atan2(s.offset.x, s.offset.z)) * k
    this.reach = lerp(this.reach, Math.hypot(s.offset.x, s.offset.z), k)
    this.rise = lerp(this.rise, s.offset.y, k)
    this.look.lerp(s.look, k)

    const a = this.angle + this.yaw
    const reach = this.reach * lerp(Math.cos(this.pitch * 0.8), 1, this.sink) * (1 + portrait * 0.25)
    const p = camera.position
    this.y = lerp(this.y, surf.y + (mode === 'wipeout' ? 0 : surf.under), damp(mode === 'wipeout' ? 4 : 9, dt))
    p.set(x + Math.sin(a) * reach, this.y + this.rise + Math.sin(this.pitch) * this.reach, z + Math.cos(a) * reach)
    // Dry unless he goes under, and then only for as long as he does.
    const down = mode === 'wipeout' ? surf.under > 0.75 && surf.modeTime > 0.2 : surf.under > 0.18
    this.sink = lerp(this.sink, down ? 1 : 0, damp(down ? 8 : 6, dt))
    const floor = Math.max(surf.sea.height(p.x, p.z), surf.sea.height(p.x + 0.5, p.z), surf.sea.height(p.x, p.z - 0.6), sandHeight(p.x, p.z)) + (this.barrel > 0.25 ? 0.22 : 0.5)
    const need = Math.max(0, floor - p.y)
    this.lift = lerp(this.lift, need, damp(need > this.lift ? 10 : 2.5, dt))
    p.y += Math.max(this.lift, need - 0.3)
    if (this.sink > 0.01) {
      const top = surf.sea.height(p.x, p.z)
      const bed = top - surf.sea.depth(p.x, p.z)
      const deep = Math.min(top - 0.5, Math.max(bed + 0.35, this.y - surf.under - 0.75 + this.pitch))
      p.y = lerp(p.y, deep, this.sink)
    }

    const rumble = mode === 'stand' ? 0.004 * smoothstep(5, 10, surf.speed) + 0.012 * (1 - smoothstep(-1, 5, wave?.face ?? 99)) : 0
    this.shake = lerp(this.shake, mode === 'wipeout' ? 0.12 * Math.exp(-surf.modeTime * 2.5) : rumble, damp(10, dt))
    p.x += (Math.sin(time * 17) + Math.sin(time * 29 + 2)) * 0.6 * this.shake
    p.y += (Math.sin(time * 21 + 1) + Math.sin(time * 33)) * 0.6 * this.shake

    // Looked away with the mouse, he stays in the middle of the picture.
    const away = Math.min(1, (Math.abs(this.yaw) + Math.abs(this.pitch)) / 0.7)
    camera.lookAt(
      x + lerp(this.look.x, 0, away), this.y + lerp(lerp(this.look.y, 0.7, away), lerp(this.look.y, 0.2, away) + (mode === 'wipeout' ? 0.1 : 0.55) - surf.under, this.sink), z + lerp(this.look.z, 0, away),
    )
    // Lean into turns, more when following than when watching.
    this.roll = lerp(this.roll, mode === 'stand' ? surf.turn * (this.view === 'follow' && this.barrel < 0.25 ? 0.13 : 0.06) : 0, damp(5, dt))
    camera.rotateZ(this.roll)
    camera.fov = lerp(camera.fov, s.fov + portrait * 22, damp(3.5, dt))
    camera.updateProjectionMatrix()
  }
}
