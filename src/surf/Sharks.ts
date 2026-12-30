import { angleTo, clamp, damp, lerp, smoothstep, type Vec3 } from '../core/math.ts'
import type { OceanSampler } from '../ocean/types.ts'
import type { SurfPhysics } from './SurfPhysics.ts'

/**
 * Tiger sharks, with no drawing. They behave much as the people who study them describe: they cruise, they are drawn by splashing,
 * they circle what makes them curious and may bump it. Someone who keeps still bores them, and one that gets a hand on the
 * nose swims off. On a wave they are simply in the way.
 */
export type SharkState = 'cruise' | 'circle' | 'charge' | 'leave' | 'cross'
export type Shark = {
  x: number
  y: number
  z: number
  heading: number
  pitch: number
  speed: number
  depth: number // of its back's middle below the surface, in metres. The fin shows above 0.55
  bend: number // which way its body curves, -1..1
  swim: number // radians of tail beats
  state: SharkState
  time: number // seconds in that state
  curious: number // 0 bored, 1 comes to look, 2 has made up its mind
  way: 1 | -1 // which way round it circles
  ring: number // how far out
  close: number // the nearest it has been to someone riding past
  wander: number
}
export type SharkEvent = { type: 'circling' | 'charge' | 'shoved' | 'hit' | 'bored' | 'past'; shark: Shark; gap?: number }
type Rider = Pick<SurfPhysics, 'x' | 'z' | 'vx' | 'vz' | 'mode' | 'modeTime' | 'paddling' | 'caught' | 'heading' | 'speed' | 'dive' | 'wave' | 'spinning'>

/** The fin breaks the surface when its back is no deeper than this. */
export const FIN = 0.55
/** Nose to where its weight is. */
const NOSE = 1.5
/** They do not come where there is less water than this. */
const SHALLOW = 1.5
/** Close enough to put a hand on its nose. */
const REACH = 4.6
const TOUCH = 1.15 // and close enough to hit the board
const BUMP = 0.95 // riding into one
const NEAR = 2.8 // passing this close to one takes nerve

export class Sharks {
  readonly all: Shark[] = []
  onEvent: (e: SharkEvent) => void = () => {}
  private sea: OceanSampler
  private random: () => number
  private nerve = 0
  private calm = 0 // seconds before any of them may take an interest
  private next = 0 // and before one turns up in front of a rider
  private water: Vec3 = { x: 0, y: 0, z: 0 }

  constructor(sea: OceanSampler, random: () => number = Math.random) {
    this.sea = sea
    this.random = random
  }

  /** How many there are, and how bold: 0 shy, 1 fearless. */
  set(count: number, nerve: number, at: { x: number; z: number }) {
    this.nerve = nerve
    this.all.length = Math.min(this.all.length, count)
    while (this.all.length < count) this.all.push(this.make(at))
    this.rest(6)
  }

  /** They have had their look, and leave him be for a while. */
  rest(seconds: number) {
    this.calm = Math.max(this.calm, seconds)
    for (const s of this.all) {
      if (s.state === 'circle' || s.state === 'charge') this.go(s, 'leave')
      s.curious = 0
    }
  }

  /** He has been put somewhere else, so they are too. They have not forgotten him. */
  scatter(at: { x: number; z: number }) {
    for (const s of this.all) Object.assign(s, this.make(at), { curious: Math.min(s.curious, 0.8) })
    this.calm = Math.max(this.calm, 2)
  }

  private make(at: { x: number; z: number }): Shark {
    const a = this.random() * Math.PI * 2
    const far = 16 + 14 * this.random()
    return {
      x: at.x + Math.sin(a) * far, y: -2, z: Math.min(at.z + Math.cos(a) * far, 45), heading: this.random() * 6.28, pitch: 0, speed: 1.2, depth: 1.4, bend: 0, swim: this.random() * 9,
      state: 'cruise', time: 0, curious: 0, way: this.random() < 0.5 ? 1 : -1, ring: 9, close: 99, wander: this.random() * 100,
    }
  }

  private go(s: Shark, state: SharkState) {
    s.state = state
    s.time = 0
  }

  /** The one to worry about, if there is one. */
  get hunter() {
    return this.all.find((s) => s.state === 'charge') ?? this.all.find((s) => s.state === 'circle')
  }
  /** The one to keep an eye on: hunting him, or lying in his way. */
  get worry() {
    return this.hunter ?? this.all.find((s) => s.state === 'cross')
  }
  /** 0 nothing, 1 it is upon him. */
  threat(surf: Rider) {
    const h = this.hunter
    if (!h) return 0
    const d = Math.hypot(h.x - surf.x, h.z - surf.z)
    return h.state === 'charge' ? lerp(0.7, 1, 1 - smoothstep(2, 12, d)) : 0.25 + 0.3 * clamp(h.curious - 1, 0, 1)
  }
  /** Is one near enough to push away right now? */
  within(surf: Rider) {
    const h = this.hunter
    return !!h && h.state === 'charge' && Math.hypot(h.x - surf.x, h.z - surf.z) < REACH + NOSE * 0.5
  }

  /** A hand on its nose. True if there was one to push. */
  shove(surf: Rider) {
    const h = this.hunter
    if (!h || !this.within(surf)) return false
    // It veers off to whichever side it was already leaning.
    h.heading += h.way * 1.5
    h.speed = 4.5
    this.go(h, 'leave')
    this.onEvent({ type: 'shoved', shark: h })
    this.rest(16 - 7 * this.nerve)
    return true
  }

  step(dt: number, surf: Rider) {
    this.calm = Math.max(0, this.calm - dt)
    const waiting = (surf.mode === 'sit' || surf.mode === 'prone') && !surf.caught
    const riding = surf.mode === 'stand'
    if (riding) this.meet(dt, surf)
    else this.next = 2.2 + 1.5 * this.random()
    for (const s of this.all) this.move(s, dt, surf, waiting, riding)
  }

  /** Someone riding finds one lying across the way ahead. */
  private meet(dt: number, surf: Rider) {
    this.next -= dt
    const w = surf.wave
    if (this.next > 0 || !w || this.nerve <= 0 || surf.modeTime < 2) return
    const s = this.all.find((k) => k.state !== 'cross')
    this.next = lerp(8, 4.2, this.nerve) * (0.8 + 0.5 * this.random())
    // Far enough off to be seen in time, and seldom exactly in his path.
    const t = lerp(3.4, 2.7, this.nerve)
    const x = surf.x + surf.vx * t
    const z = surf.z + surf.vz * t + (this.random() - 0.5) * 3
    if (!s || surf.speed < 4 || this.sea.depth(x, z) < SHALLOW || Math.abs(surf.vx) < 2) return
    Object.assign(s, { x, z, heading: this.random() * 6.28, speed: 0.7, depth: 1.5, bend: 0, close: 99, pitch: 0 })
    this.go(s, 'cross')
  }

  private move(s: Shark, dt: number, surf: Rider, waiting: boolean, riding: boolean) {
    s.time += dt
    const dx = surf.x - s.x
    const dz = surf.z - s.z
    const d = Math.hypot(dx, dz)
    const to = Math.atan2(dx, dz)
    const { nerve } = this
    const alone = !this.all.some((o) => o !== s && (o.state === 'circle' || o.state === 'charge'))
    let want = s.heading
    let speed = 1.2
    let depth = 1.1
    let agile = 0.9 // radians a second

    // Splashing hands carry a long way under water. Sitting still, there is little to notice.
    if (waiting && this.calm <= 0 && d < 40) {
      const noise = surf.paddling ? 0.17 + 0.16 * nerve : surf.spinning ? 0.1 : s.state === 'cruise' ? 0.02 + 0.05 * nerve : lerp(-0.075, 0.045, smoothstep(0.35, 1, nerve))
      s.curious = clamp(s.curious + noise * dt, 0, 2.2)
    } else if (!waiting) s.curious = Math.max(0, s.curious - 0.02 * dt)

    if (s.state === 'cruise') {
      s.wander += dt
      // Round and about, never too far away, now and then up at the top with its fin out.
      const home = smoothstep(16, 34, d)
      want = s.heading + Math.sin(s.wander * 0.23) * 0.5 + angleTo(s.heading, to) * home * 0.8 - angleTo(s.heading, to) * (1 - smoothstep(7, 13, d)) * 0.7
      depth = 0.95 - 0.62 * smoothstep(0.1, 0.7, Math.sin(s.wander * 0.31))
      if (s.curious > 1 && alone && waiting) {
        s.ring = 9.5
        // Whichever way round is easier for it to join.
        s.way = angleTo(to, s.heading) > 0 ? 1 : -1
        this.go(s, 'circle')
        this.onEvent({ type: 'circling', shark: s })
      }
    } else if (s.state === 'circle') {
      s.ring = Math.max(5, s.ring - dt * (0.28 + 0.3 * nerve))
      // Along the circle, and in or out to stay on it.
      want = to + s.way * (Math.PI / 2 - clamp((d - s.ring) * 0.28, -0.7, 1.15))
      speed = d > s.ring + 6 ? 3.6 : 2.3
      depth = 0.34
      agile = 1.5
      if (s.curious < 0.75 || !waiting) {
        if (waiting) this.onEvent({ type: 'bored', shark: s })
        this.go(s, 'leave')
      } else if (s.time > lerp(7.5, 2.8, nerve) && s.curious > lerp(1.35, 1.1, nerve) && d < s.ring + 2.5) {
        this.go(s, 'charge')
        this.onEvent({ type: 'charge', shark: s })
      }
    } else if (s.state === 'charge') {
      // First it swings out and round, then comes straight in.
      want = to
      const aimed = Math.abs(angleTo(s.heading, to)) < 0.35
      speed = aimed ? lerp(4.4, 6.2, nerve) : 2.4
      agile = 2.6
      depth = lerp(0.3, 0.5, 1 - smoothstep(2, 6, d))
      if (!waiting || surf.dive > 0.3 || s.time > 9) this.go(s, 'leave')
      else if (d < TOUCH + NOSE * 0.55 && aimed) {
        this.go(s, 'leave')
        this.onEvent({ type: 'hit', shark: s })
        this.rest(24 - 8 * nerve)
      }
    } else if (s.state === 'cross') {
      want = s.heading + 0.25 * Math.sin(s.time)
      speed = 0.8
      depth = lerp(1.5, 0.18, smoothstep(0, 0.6, s.time))
      if (riding) {
        s.close = Math.min(s.close, d)
        if (d < BUMP) {
          this.go(s, 'leave')
          this.onEvent({ type: 'hit', shark: s })
          this.rest(12)
        } else if (d > s.close + 1.2 && s.close < 9) {
          if (s.close < NEAR) this.onEvent({ type: 'past', shark: s, gap: s.close })
          this.go(s, 'leave')
        }
      }
      if (s.time > 7 || !riding) this.go(s, 'leave')
    } else {
      want = to + Math.PI + s.way * 0.5
      speed = s.time < 1.6 ? 3.8 : 1.8
      agile = 1.8
      depth = 0.4 + 1.1 * smoothstep(0.4, 2.5, s.time)
      if (s.time > 8 || d > 28) this.go(s, 'cruise')
    }

    // Too little water ahead: round it comes, towards the deep.
    const ahead = this.sea.depth(s.x + Math.sin(s.heading) * 5, s.z + Math.cos(s.heading) * 5)
    if (ahead < SHALLOW + 0.4) want = Math.PI + (angleTo(Math.PI, s.heading) > 0 ? 0.5 : -0.5)

    const turn = clamp(angleTo(s.heading, want) * 2.2, -agile, agile)
    s.heading += turn * dt
    s.bend = lerp(s.bend, clamp(turn / 1.6, -1, 1), damp(4, dt))
    s.speed = lerp(s.speed, speed, damp(s.state === 'charge' ? 2.4 : 1.6, dt))
    // A tail beat carries it about half its length, a little more in a sprint.
    s.swim += ((s.speed * Math.PI * 2) / lerp(1.7, 2.3, smoothstep(2, 6, s.speed))) * dt
    // It swims in moving water, though it is strong enough not to be thrown about.
    this.sea.velocity(s.x, s.z, this.water)
    s.x += (Math.sin(s.heading) * s.speed + this.water.x * 0.25) * dt
    s.z += (Math.cos(s.heading) * s.speed + this.water.z * 0.25) * dt
    const was = s.depth
    s.depth = lerp(s.depth, depth, damp(1.6, dt))
    const top = this.sea.height(s.x, s.z)
    const room = Math.max(0.3, this.sea.depth(s.x, s.z) - 0.75)
    s.y = top - Math.min(s.depth, room)
    // Follows the water's slope, and tips its nose the way it is going.
    const e = 1.1
    const slope = (this.sea.height(s.x + Math.sin(s.heading) * e, s.z + Math.cos(s.heading) * e) - this.sea.height(s.x - Math.sin(s.heading) * e, s.z - Math.cos(s.heading) * e)) / (2 * e)
    s.pitch = lerp(s.pitch, Math.atan(slope) * 0.8 + clamp((was - s.depth) / Math.max(dt, 1e-3) / Math.max(s.speed, 1), -0.35, 0.35), damp(5, dt))
  }
}
