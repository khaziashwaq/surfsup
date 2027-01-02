import { G, angleTo, clamp, damp, lerp, smoothstep, type Vec3 } from '../core/math.ts'
import type { BreakPoint, OceanSampler } from '../ocean/types.ts'

// The board and its rider, with no rendering, so it can be run headless.
// It knows the sea only through OceanSampler, so it will ride any ocean that implements that.
// Heading 0 faces the beach; turning to the rider's left increases it.

export type Mode = 'sit' | 'prone' | 'stand' | 'wipeout' | 'climb' | 'done' | 'wade'
export type SurfInput = {
  paddle: boolean
  steer: number // -1..1, +1 is left
  pop: boolean // pressed this step: pop up, duck dive when paddling out, or jump off the top of a wave
  spin: boolean // pressed this step: swing the board round to face the other way
  stall?: boolean // held while riding: weight back, slow down
}
export type Ride = { time: number; distance: number; topSpeed: number; barrel: number }
/** Off the lip and back: seconds in the air, metres above the water at most, radians turned. */
export type Air = { time: number; high: number; spin: number }
export type SurfEvent =
  | { type: 'stand' | 'dive' | 'edge' | 'leap' }
  | { type: 'launch' }
  | { type: 'land'; air: Air; hard: number }
  | { type: 'missed'; message: string }
  | { type: 'wipeout'; message: string; ride?: Ride }
  | { type: 'rideEnd'; message: string; ride: Ride; made: boolean }

/** The rider's real body. This file decides where the board goes; that decides what becomes of the man on it. */
export interface LooseBodies {
  /** One step of being carried along by the board. */
  carry(from: SurfPhysics, dt: number): void
  /** He has lost it: from now on nothing leads him and the board but the water. */
  start(from: SurfPhysics): void
  step(dt: number): { x: number; y: number; z: number; heading: number; board: { x: number; z: number } }
}

export type Place = {
  lineup: { x: number; z: number }
  beach?: { x: number; z: number }
  bounds: { x: [number, number]; z: [number, number] }
  /** Things to run round: where, and how wide. */
  rocks?: { x: number; z: number; r: number }[]
}

const SPIN_TIME = 0.75
/** How long he can lie on a steep face before the nose goes under: once it has him, long enough to see the word and press the key. */
const STEEP = { before: 0.55, caught: 1.35 }
/** Pressing a little early means: up as soon as it takes me. */
const EAGER = 0.6
const DIVE_TIME = 2.7
const DIVE_DEPTH = 1.3 // metres, where there is that much water
/** Shallower than the first he stands up and walks; deeper than the second he gets back on. */
const WADE: [number, number] = [0.42, 0.68]
const LEAP = 0.5 // running, he throws himself onto the board as soon as there is this much water
const WALK = 1.8
const RUN = 5.4 // m/s on hard sand, with a board under his arm
const RIP = 1.5 // m/s: water pushed in by the waves runs back out, and carries a surfer who knows to use it
const HELD_DOWN = 3 // seconds before he has hold of his board again
export const CLIMB_TIME = 2 // and how long he takes to get back on it
/** Distances across a wave, compared with one two metres high. */
/** Rising this fast at the top of a wave, in m/s, he can let the board go on up. Otherwise his knees take the bump and it stays on the water. */
const LAUNCH = 1.3
/** Pressing this long before the top still counts. */
const READY = 0.5
/** And coming down: how far across its path the board can point, and how hard it can hit, before he falls. */
const ASKEW = 1.15
const SLAM = 7.4
const scale = (w: BreakPoint) => w.size / 2
const noRide = (): Ride => ({ time: 0, distance: 0, topSpeed: 0, barrel: 0 })

export class SurfPhysics {
  mode: Mode = 'sit'
  modeTime = 0
  x = 0
  y = 0
  z = 0
  vx = 0
  vz = 0
  heading = Math.PI
  turn = 0 // how hard the board is being turned, -1..1
  slope = 0 // steepness under the board, along its heading: positive is downhill
  trim = 0 // weight along the board while riding: +1 forward for speed, -1 back to stall
  arms = 1 // paddling energy
  dive = 0 // 0 on the surface, 1 at the bottom of a duck dive
  fall: 'nose' | 'foam' | 'balance' | 'shark' = 'balance' // what threw him, the last time he fell
  under = 0 // how far below the surface that is, in metres
  bottom = 3 // how far below the surface the sand is
  /** Off the water altogether, thrown from the top of a wave. */
  aloft = false
  /** How fast he is going up. */
  vy = 0
  air: Air = { time: 0, high: 0, spin: 0 }
  paddling = false
  spinning = false
  caught = false
  inBarrel = false
  ride = noRide()
  wave: BreakPoint | undefined
  loose: LooseBodies | undefined
  onEvent: (e: SurfEvent) => void = () => {}

  readonly sea: OceanSampler
  private place: Place
  private normal: Vec3 = { x: 0, y: 1, z: 0 }
  private water: Vec3 = { x: 0, y: 0, z: 0 }
  private catchTimer = 0
  private steepTimer = 0
  private slowTimer = 0
  private eager = 0 // seconds left of having pressed early
  private chasing = 0 // id of the wave he is trying to catch
  private spinFrom = 0
  private spinBy = 0
  private spinTime = 0
  private diveTime = 0
  private atEdge = false
  private ready = 0 // seconds left of meaning to jump
  private hurry = 0 // 0 walking, 1 flat out

  constructor(sea: OceanSampler, place: Place) {
    this.sea = sea
    this.place = place
    this.toLineup()
  }

  get speed() {
    return Math.hypot(this.vx, this.vz)
  }

  /** 1 when pointing at the beach, -1 when pointing out to sea. */
  get facing() {
    return Math.cos(this.heading)
  }

  toLineup() {
    this.x = this.place.lineup.x
    this.z = this.place.lineup.z
    this.vx = this.vz = this.dive = this.diveTime = this.turn = this.under = 0
    this.heading = Math.PI
    this.arms = 1
    this.spinning = false
    this.ride = noRide()
    this.setMode('sit')
    this.y = this.sea.height(this.x, this.z)
  }

  /** On the sand, board under his arm, looking out to sea. */
  toBeach() {
    this.toLineup()
    if (!this.place.beach) return
    Object.assign(this, this.place.beach)
    this.setMode('wade')
    this.settle()
  }

  /** Something hits his board from below. */
  knock(message: string) {
    if (this.mode !== 'wipeout') this.wipeout(message, 'shark')
  }

  private setMode(mode: Mode) {
    if (mode !== 'wade') this.hurry = 0
    this.mode = mode
    this.modeTime = this.catchTimer = this.steepTimer = this.slowTimer = this.eager = 0
    this.paddling = this.inBarrel = this.aloft = false
    this.settling = 0
    this.vy = 0
    if (mode !== 'stand') {
      this.caught = false
      this.trim = 0
    }
  }

  private wipeout(message: string, fall: SurfPhysics['fall'] = 'foam') {
    this.fall = fall
    const ride = this.mode === 'stand' ? this.ride : undefined
    this.setMode('wipeout')
    this.dive = this.diveTime = 0
    this.spinning = false
    this.loose?.start(this)
    this.onEvent({ type: 'wipeout', message, ride })
  }

  private endRide(message: string, made = false) {
    this.setMode('done')
    this.onEvent({ type: 'rideEnd', message, ride: this.ride, made })
  }

  step(dt: number, input: SurfInput) {
    this.modeTime += dt
    this.wave = this.sea.breakAt(this.x, this.z)
    this.bottom = this.sea.depth(this.x, this.z)
    if (this.mode === 'wipeout') {
      this.stepWipeout(dt)
      if ((this.mode as Mode) !== 'wipeout') this.loose?.carry(this, dt)
      return
    }

    if (this.mode === 'done') {
      // Ride over: the board coasts round to point at the beach.
      this.turn = lerp(this.turn, 0, damp(7, dt))
      this.heading += angleTo(this.heading, 0.35) * damp(1.8, dt)
      this.glide(dt, 1, 0.9, 0.05)
      if (this.modeTime > 5 || (this.modeTime > 1.2 && (input.paddle || input.spin))) this.headOut()
    } else if (this.mode === 'stand') this.stepRide(dt, input)
    else if (this.mode === 'wade') this.stepWade(dt, input)
    else if (this.mode === 'climb') this.stepClimb(dt)
    else this.stepFloat(dt, input)
    this.stayInBounds(dt)
    this.settle(dt)
    if ((this.mode as Mode) !== 'wipeout') this.loose?.carry(this, dt)
  }

  /** Puts him on the water, on the sand if there is none, or under it. */
  private settle(dt = 0) {
    const top = this.sea.height(this.x, this.z)
    if (this.aloft) return this.touchDown(top)
    if (this.mode === 'stand' && dt > 0) {
      // Left to itself the board would carry on up. Where the wave starts to fall away under him he can let it.
      const rise = (top - this.y) / dt
      const w = this.wave
      if (this.ready > 0 && w && w.ahead < 2.6 && w.ahead > -2 && this.vy > LAUNCH && this.vy - rise > 0.1 && rise < 3.6) return this.launch(dt)
      this.vy = clamp(lerp(this.vy, rise, damp(26, dt)), -12, 12)
    }
    this.bottom = this.sea.depth(this.x, this.z)
    const room = Math.max(0, this.bottom - 0.5)
    // Under a passing wave the water he is in rises, but less than the crest does.
    const down = Math.min(room, DIVE_DEPTH * this.dive + Math.max(0, top) * 0.5 * this.dive)
    this.under = down
    this.y = top - down + Math.max(0, -this.bottom)
  }

  // ---- in the air ----

  private launch(dt: number) {
    this.aloft = true
    this.air = { time: 0, high: 0, spin: 0 }
    // The lip throws whatever is on it up and out.
    this.ready = 0
    this.vy = clamp(this.vy + 0.5, 2.3, 4.4)
    this.y += this.vy * dt
    this.onEvent({ type: 'launch' })
  }

  /** Nothing acts on him but his weight, the air, and what is left of the throw. */
  private fly(dt: number, steer: number) {
    const { air } = this
    this.turn = lerp(this.turn, steer, damp(9, dt))
    const by = this.turn * 4.4 * dt
    this.heading += by
    air.spin += by
    air.time += dt
    this.vy -= G * dt
    this.y += this.vy * dt
    // Thrown forward with the lip, so that he comes down on the face and not behind it.
    const w = this.wave
    if (w) {
      this.vz += clamp(w.speed + 1.7 - this.vz, 0, 20 * dt)
      this.vx *= Math.exp(-dt * 0.25)
    }
    this.x += this.vx * dt
    this.z += this.vz * dt
    this.slope = lerp(this.slope, 0, damp(3, dt))
  }

  /** Where he meets the water again, and whether he stays on. */
  private touchDown(top: number) {
    const { air } = this
    this.under = 0
    this.bottom = this.sea.depth(this.x, this.z)
    air.high = Math.max(air.high, this.y - top)
    if (this.y > top) return
    this.aloft = false
    this.sea.velocity(this.x, this.z, this.water)
    // What counts is how squarely he meets the water: going down with the slope of it is no blow at all.
    const { normal: n, water: v } = this
    this.sea.normal(this.x, this.z, n)
    const hard = Math.max(0, (v.x - this.vx) * n.x + (v.y - this.vy) * n.y + (v.z - this.vz) * n.z)
    this.y = top
    this.vy = v.y
    // Backwards is a way to land too; sideways is not.
    const off = Math.abs(angleTo(this.heading, Math.atan2(this.vx, this.vz)))
    this.onEvent({ type: 'land', air, hard })
    if (hard > SLAM) return this.wipeout('Too flat. Come down with the slope of the wave.', 'balance')
    if (air.time > 0.22 && off > ASKEW) return this.wipeout('Landed sideways. Point the board where you are going.', 'balance')
    // His knees take it, but it costs him a little speed.
    this.settling = 0.35 * smoothstep(0.15, 0.5, air.time)
    const keep = 1 - 0.028 * clamp(hard - 1.5, 0, 6)
    this.vx *= keep
    this.vz *= keep
  }

  /** Done with a wave. Well inside, there is only one way to go: he swings round to face the sea. */
  private headOut() {
    this.setMode(this.bottom < WADE[0] ? 'wade' : 'sit')
    if (this.z > 25 && this.facing > -0.2) this.swing(Math.PI)
  }

  private settling = 0 // seconds until the board is on its rail again

  private swing(to: number) {
    this.spinning = true
    this.spinTime = 0
    this.spinFrom = this.heading
    this.spinBy = angleTo(this.heading, to)
  }

  /** Straight out to sea, or straight at the beach. */
  private swinging(dt: number) {
    this.spinTime += dt
    this.heading = this.spinFrom + this.spinBy * smoothstep(0, SPIN_TIME, this.spinTime)
    this.spinning = this.spinTime < SPIN_TIME
  }

  /**
   * Gravity pulls the board down the slope of the water, and water drags on it. Drag depends on speed
   * through the water, not over the ground: a wave whose water is moving with you holds you back less.
   */
  private glide(dt: number, thrust: number, drag: number, drag2: number, grip = 4) {
    const { normal: n, water: w } = this
    this.sea.normal(this.x, this.z, n)
    this.sea.velocity(this.x, this.z, w)
    // Water moves less the deeper you go, which is the point of a duck dive.
    const still = 1 - 0.7 * this.dive
    w.x *= still
    w.z *= still
    // On a slope, only part of gravity points along the surface.
    this.vx += G * n.x * n.y * dt
    this.vz += G * n.z * n.y * dt

    // Split speed through the water into along-the-board and sideways. The rail resists sideways
    // motion and turns most of it into forward speed, which is what carving does.
    const fx = Math.sin(this.heading)
    const fz = Math.cos(this.heading)
    const rx = this.vx - w.x
    const rz = this.vz - w.z
    let along = rx * fx + rz * fz
    let side = rx * fz - rz * fx
    const kept = side * Math.exp(-dt * grip)
    if (along > 0) along = Math.sqrt(along * along + 0.8 * (side * side - kept * kept))
    side = kept
    along += (thrust - drag * along - drag2 * along * Math.abs(along)) * dt

    // White water grabs the whole board. Under it, in a duck dive, the grip is weak.
    const grab = Math.exp(-dt * 2.6 * this.sea.turbulence(this.x, this.z) * (1 - 0.92 * this.dive))
    along *= grab
    side *= grab

    this.vx = w.x + fx * along + fz * side
    this.vz = w.z + fz * along - fx * side
    // Dragging on the sand.
    const aground = 1 - smoothstep(0.1, 0.45, this.sea.depth(this.x, this.z))
    if (aground > 0) {
      const stop = Math.exp(-dt * 9 * aground)
      this.vx *= stop
      this.vz *= stop
    }
    this.x += this.vx * dt
    this.z += this.vz * dt
    this.slope = (n.x * fx + n.z * fz) / n.y
  }

  private stayInBounds(dt: number) {
    const { x: bx, z: bz } = this.place.bounds
    const ox = this.x - clamp(this.x, ...bx)
    const oz = this.mode === 'wade' ? 0 : this.z - clamp(this.z, ...bz)
    // A current that gets stronger the further out you go.
    this.vx -= ox * 1.6 * dt
    this.vz -= oz * 1.6 * dt
    const out = ox !== 0 || oz < 0
    if (out && !this.atEdge) this.onEvent({ type: 'edge' })
    this.atEdge = out
  }

  // ---- on foot in the shallows ----

  private stepWade(dt: number, input: SurfInput) {
    this.turn = lerp(this.turn, input.steer, damp(7, dt))
    this.arms = Math.min(1, this.arms + dt * 0.25)
    if (input.spin && !this.spinning) this.swing(this.facing > 0 ? Math.PI : 0)
    if (this.spinning) this.swinging(dt)
    else this.heading += this.turn * 1.9 * dt

    const deep = clamp(this.bottom, 0, 1)
    // The first steps are a walk; keep going and he breaks into a run. Water takes the run out of his legs.
    const go = input.paddle && !this.spinning
    this.hurry = go ? Math.min(1, this.hurry + dt / 0.9) : Math.max(0, this.hurry - dt * 3)
    const walk = WALK * (1 - 0.4 * deep)
    const run = lerp(RUN, 1.7, smoothstep(0.02, 0.6, deep)) * (1 - 0.12 * Math.abs(this.turn))
    const pace = go ? lerp(walk, run, smoothstep(0.25, 1, this.hurry)) : 0
    // Feet on the sand hold him against the water, though the white water still shoves.
    const w = this.water
    this.sea.velocity(this.x, this.z, w)
    const shove = 0.10 * deep + 0.16 * this.sea.turbulence(this.x, this.z)
    this.vx = lerp(this.vx, Math.sin(this.heading) * pace + w.x * shove, damp(6, dt))
    this.vz = lerp(this.vz, Math.cos(this.heading) * pace + w.z * shove, damp(6, dt))
    this.x += this.vx * dt
    this.z += this.vz * dt
    this.round(dt)
    if (this.spinning) return
    const depth = this.sea.depth(this.x, this.z)
    if (go && this.facing < -0.3 && depth > LEAP && this.hurry > 0.8) {
      // Board out in front, and onto it, with all the speed he has.
      this.setMode('prone')
      this.vx += Math.sin(this.heading) * 1.3
      this.vz += Math.cos(this.heading) * 1.3
      this.onEvent({ type: 'leap' })
    } else if (depth > WADE[1]) this.setMode(input.paddle ? 'prone' : 'sit')
  }

  /** Keeps him on the beach, and out of the rocks. */
  private round(dt: number) {
    const { bounds, rocks } = this.place
    const inland = bounds.z[1] + 18 // where the dunes begin
    if (this.z > inland) this.z = inland
    this.x = clamp(this.x, bounds.x[0] + 12, bounds.x[1] - 12)
    for (const { x, z, r } of rocks ?? []) {
      const dx = this.x - x
      const dz = this.z - z
      const d = Math.hypot(dx, dz)
      const room = r + 0.35
      if (d >= room || d < 1e-6) continue
      this.x = x + (dx / d) * room
      this.z = z + (dz / d) * room
      // What is left of his speed goes round it.
      // Nobody runs on the spot against a rock: he turns to go round it, whichever way is nearer.
      if (this.speed > 0.5) this.heading += Math.sign(angleTo(Math.atan2(-dx, -dz), this.heading) || 1) * dt * 2.5
      const into = (this.vx * dx + this.vz * dz) / d
      if (into < 0) {
        this.vx -= (into * dx) / d
        this.vz -= (into * dz) / d
      }
    }
  }

  // ---- sitting, spinning, paddling, duck diving ----

  private stepFloat(dt: number, input: SurfInput) {
    this.turn = lerp(this.turn, input.steer, damp(7, dt))
    if (input.spin && !this.spinning && !this.caught) {
      // Sit up and swing the legs: straight out to sea, or straight at the beach.
      this.setMode('sit')
      this.swing(this.facing > 0 ? Math.PI : 0)
    }
    if (this.spinning) this.swinging(dt)
    else this.heading += this.turn * (this.mode === 'sit' ? 1.5 : 1) * dt

    if (this.diveTime > 0) {
      this.diveTime = Math.max(0, this.diveTime - dt)
      this.dive = Math.sin(Math.PI * (this.diveTime / DIVE_TIME)) ** 0.5
    } else this.dive = 0

    if (this.mode === 'sit') {
      this.arms = Math.min(1, this.arms + dt * 0.2)
      if (input.paddle && !this.spinning) this.setMode('prone')
    }
    this.paddling = this.mode === 'prone' && input.paddle && !this.dive && this.modeTime > 0.25
    // Fresh arms sprint; tired arms still plod.
    const thrust = this.paddling ? 1 + 0.95 * smoothstep(0, 0.25, this.arms) : 0
    if (this.paddling) this.arms = Math.max(0, this.arms - dt / 8)
    else if (this.mode === 'prone') this.arms = Math.min(1, this.arms + dt * 0.08)
    this.glide(dt, thrust, this.mode === 'sit' ? 1.6 : 0.62, 0.04)
    if (this.paddling && this.facing < -0.3) {
      // Not while white water is rushing the other way.
      const v = this.wave
      const against = v && v.face < -2.5 ? smoothstep(-22, -12, v.ahead) * (1 - smoothstep(4, 9, v.ahead)) : 0
      this.z -= RIP * smoothstep(6, 26, this.z) * (1 - 0.5 * smoothstep(70, 90, this.z)) * (1 - against) * dt
    }
    if (this.bottom < WADE[0] && !this.caught && !this.dive) return this.setMode('wade')
    if (input.pop && this.mode === 'prone' && this.facing < -0.2 && !this.diveTime && this.bottom > 0.9) {
      this.diveTime = DIVE_TIME
      this.onEvent({ type: 'dive' })
    }

    const w = this.wave
    if (w && w.size > 0.9) this.meetWave(dt, input, w)
    if (this.mode === 'prone' && !input.paddle && !this.dive && !this.caught && this.modeTime > 1 && this.speed < 0.9 && (!w || w.ahead > 14 || w.ahead < -4)) {
      this.setMode('sit') // nothing going on: sit back up
    }
  }

  private meetWave(dt: number, input: SurfInput, w: BreakPoint) {
    const { face: d } = w
    const u = w.ahead / scale(w) // a big wave is wide as well as tall
    const hit = d < -2.5 && u > -1 && u < 2
    if (this.mode === 'sit') {
      if (hit) this.wipeout('Caught inside. The wave broke right on you.')
      return
    }
    if (this.facing < -0.2) return // heading out: go under the white water, or be dragged back by it
    if (hit && !this.dive) {
      return this.wipeout(this.z > 5 ? 'Too far in. Start paddling later, so you meet it as it steepens.' : 'Too deep. The wave had already broken there.')
    }
    if (this.facing < 0.3) return

    const onFace = u > -0.3 && u < 6 && this.slope > 0.2
    this.catchTimer = onFace && this.vz > w.speed * 0.75 ? this.catchTimer + dt : 0
    if (this.catchTimer > 0.12) {
      if (!this.caught) this.steepTimer = 0
      this.caught = true
    }
    if (this.caught && (u > 7 || u < -1.5)) this.caught = false

    // Lying down on a face this steep for long buries the nose.
    this.steepTimer = this.slope > 0.6 ? this.steepTimer + dt : 0
    if (this.steepTimer > (this.caught ? STEEP.caught : STEEP.before)) {
      return this.wipeout(this.caught ? 'Nosedive! Pop up as soon as it lifts you.' : 'Nosedive! You were too slow. Start paddling sooner.', 'nose')
    }
    if (input.pop && w.ahead < 16 && !this.caught && !this.eager) this.eager = EAGER
    else if (this.eager && !this.caught) {
      this.eager = Math.max(0, this.eager - dt)
      if (!this.eager) return this.wipeout('Too early. Wait until the wave is carrying you.', 'balance')
    }
    if (this.caught && (input.pop || this.eager)) {
      this.ride = noRide()
      this.setMode('stand')
      this.caught = true
      return this.onEvent({ type: 'stand' })
    }
    if (u > 0 && u < 6) this.chasing = w.id
    if (u < -2.2 && this.chasing === w.id) {
      this.chasing = 0
      this.onEvent({
        type: 'missed',
        message: this.arms <= 0.05 ? 'Your arms gave out. Start paddling a little later.' : 'It rolled under you. Start paddling a little sooner.',
      })
    }
  }

  // ---- riding ----

  private stepRide(dt: number, input: SurfInput) {
    if (this.aloft) {
      this.fly(dt, input.steer)
      this.ride.time += dt
      this.ride.distance += this.speed * dt
      return
    }
    this.ready = input.pop ? READY : Math.max(0, this.ready - dt)
    // Light on his toes: the board starts to come round at once, and tighter the faster the water goes past the fins.
    // Fresh out of the air it lands on its flat, and needs a moment before it is on its rail.
    this.settling = Math.max(0, this.settling - dt)
    const steer = input.steer * (1 - 0.8 * smoothstep(0, 0.35, this.settling))
    this.turn = lerp(this.turn, steer, damp(Math.abs(steer) > Math.abs(this.turn) ? 11 : 8, dt))
    this.heading += this.turn * lerp(1.45, 1.85, smoothstep(2.5, 7, this.speed)) * dt
    this.trim = lerp(this.trim, input.stall ? -1 : input.paddle ? 1 : 0, damp(5, dt))
    this.glide(dt, 0, 0.17 - 0.05 * Math.max(0, this.trim) + 0.45 * Math.max(0, -this.trim), 0.03, 7)

    const { ride, wave: w } = this
    ride.time += dt
    ride.distance += this.speed * dt
    ride.topSpeed = Math.max(ride.topSpeed, this.speed)
    if (!w || w.size < 1.2) return this.endRide('You rode it all the way in!', true)

    const { face: d } = w
    const u = w.ahead / scale(w)
    this.inBarrel = d < -0.6 && u < 2.6 && u > 0.6
    if (this.inBarrel) {
      ride.barrel += dt
      // Inside, the wall curls over and shoulders him down and out from under the roof.
      this.vz += Math.max(0, 1.7 - u) * 4 * dt
    }
    if (d < -6.5 && u < 3.2) return this.wipeout('The wave caught up with you. Stay ahead of the foam.')
    if (u < -0.9) return this.endRide('Kicked out over the back.')
    this.steepTimer = this.slope > 1.3 ? this.steepTimer + dt : 0
    if (this.steepTimer > 1) return this.wipeout('Nosedive! Angle along the wave, not straight down.', 'nose')
    this.slowTimer = this.speed < 2.6 ? this.slowTimer + dt : 0
    if (this.slowTimer > 0.9) this.endRide('You ran out of wave. Stay close to the steep part.')
  }

  // ---- falling ----

  /** Beside his board, with his arms over it: up, and round to face the sea. */
  private stepClimb(dt: number) {
    this.turn = lerp(this.turn, 0, damp(7, dt))
    this.glide(dt, 0, 1.6, 0.04)
    if (this.bottom < WADE[0]) return this.setMode('wade')
    const w = this.wave
    if (w && w.size > 0.9 && w.face < -2.5 && Math.abs(w.ahead / scale(w)) < 1) return this.wipeout('Another one! Hold your breath.')
    if (this.modeTime > CLIMB_TIME) this.headOut()
  }

  private stepWipeout(dt: number) {
    let deepest = Infinity
    if (this.loose) {
      const at = this.loose.step(dt)
      this.x = at.x
      this.z = at.z
      this.heading = at.heading
      deepest = at.y
      if (this.modeTime >= HELD_DOWN && this.sea.depth(at.x, at.z) >= WADE[0]) {
        // The board is what the rest of the game follows, so it carries on from there.
        this.x = at.board.x
        this.z = at.board.z
        this.y = this.sea.height(this.x, this.z)
        this.bottom = this.sea.depth(this.x, this.z)
        this.under = this.vx = this.vz = 0
        this.arms = Math.max(this.arms, 0.5)
        return this.setMode(this.bottom < WADE[0] ? 'wade' : 'climb')
      }
    } else {
      this.sea.velocity(this.x, this.z, this.water)
      this.vx = lerp(this.vx, this.water.x, damp(2, dt))
      this.vz = lerp(this.vz, this.water.z, damp(2, dt))
      this.x += this.vx * dt
      this.z += this.vz * dt
    }
    this.y = this.sea.height(this.x, this.z)
    this.under = this.loose && this.modeTime < HELD_DOWN ? Math.max(0, this.y - deepest) : 0
    if (this.modeTime < HELD_DOWN) return
    this.vx = this.vz = 0
    this.arms = Math.max(this.arms, 0.5)
    this.headOut()
  }
}
