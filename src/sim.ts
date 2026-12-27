// PROTOTYPE. Wave and board physics, with no rendering, so it can be run headless.
// World: +z is the beach, -z the horizon, y is up. Units are metres and seconds.
// Heading 0 faces the beach; turning to the rider's left increases it.

const G = 9.81
export const WAVE_SPEED = 5.2
const BREAK_Z = -2 // where the peak starts to break; the line-up is z = 0
export const TURN_TIME = 0.7 // swinging the board round to face the beach
const FADE_START = 82
const FADE_END = 98

const MADE_IT = 'You rode it all the way in!'

export type Wave = { z: number; peakX: number; size: number; out: number; age: number; fast: number }
export type Mode = 'sit' | 'prone' | 'stand' | 'wipeout' | 'done'
export type Input = { paddle: boolean; popUp: boolean; steer: number } // steer: +1 = left

export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Distance along the crest from the breaking edge: positive is open face, negative has broken. */
export function openFace(w: Wave, x: number) {
  const dx = x - w.peakX
  return Math.sqrt(dx * dx + 4) - 2 - w.out
}

export function waveSize(w: Wave) {
  return w.size * lerp(0.65, 1, smoothstep(-80, BREAK_Z, w.z)) * (1 - smoothstep(FADE_START, FADE_END, w.z))
}

// Keep in step with waveHeight() in water.ts.
export function waveHeight(w: Wave, x: number, z: number) {
  const d = openFace(w, x)
  const shoulder = smoothstep(0, 30, d)
  const broken = smoothstep(-4, -10, d)
  const A = waveSize(w) * (1 - 0.45 * shoulder) * (1 - 0.4 * broken)
  const L = lerp(1.35, 4.5, shoulder)
  const u = z - w.z
  const s = 1 / Math.cosh(u / (u > 0 ? L : L * 1.8))
  const trough = (u - 2.4 * L) / L
  return A * (s * s - 0.16 * Math.exp(-trough * trough))
}

export class Sim {
  waves: Wave[] = []
  mode: Mode = 'sit'
  level = 0 // goes up with every completed ride: bigger, faster-breaking waves
  x = 0
  z = 0
  y = 0
  vx = 0
  vz = 0
  heading = 0
  arms = 1 // paddling energy, 0..1
  caught = false
  message = ''
  modeTime = 0
  rideTime = 0
  rideDistance = 0
  barrelTime = 0
  inBarrel = false
  topSpeed = 0
  slope = 0 // steepness under the board, along its heading
  turn = 0
  private catchTimer = 0
  private steepTimer = 0
  private slowTimer = 0
  private nextWave = 0
  private setCount = 0
  private random: () => number

  constructor(random: () => number = Math.random) {
    this.random = random
    this.spawn(-62)
    this.nextWave = 11
  }

  get speed() {
    return Math.hypot(this.vx, this.vz)
  }

  height(x: number, z: number) {
    let h = 0
    for (const w of this.waves) h += waveHeight(w, x, z)
    return h
  }

  /** The wave the player is on, or the next one coming. */
  get nearest(): Wave | undefined {
    let best: Wave | undefined
    for (const w of this.waves) if (w.z < this.z + 3 && (!best || w.z > best.z)) best = w
    return best
  }

  private spawn(z: number) {
    const side = this.random() < 0.5 ? -1 : 1
    this.waves.push({
      z,
      peakX: this.x + side * lerp(7, 10, this.random()),
      size: lerp(1.75, 2.2, this.random()) + Math.min(this.level, 6) * 0.1,
      fast: Math.min(this.level, 6) * 0.3,
      out: 0,
      age: 0,
    })
  }

  private setMode(mode: Mode) {
    this.mode = mode
    this.modeTime = 0
  }

  private wipeout(message: string) {
    this.message = message
    this.caught = false
    this.inBarrel = false
    this.setMode('wipeout')
  }

  /** Back to the line-up, ready for another wave. */
  reset() {
    this.x = this.z = this.vx = this.vz = this.heading = 0
    this.arms = 1
    this.caught = this.inBarrel = false
    this.rideTime = this.rideDistance = this.barrelTime = this.topSpeed = 0
    this.catchTimer = this.steepTimer = this.slowTimer = 0
    this.message = ''
    // Always a fresh wave on the horizon, at the current level.
    this.waves = []
    this.spawn(-62)
    this.nextWave = 11
    this.setMode('sit')
  }

  step(dt: number, input: Input) {
    this.modeTime += dt
    this.stepWaves(dt)

    if (this.mode === 'sit') this.stepSit(dt, input)
    else if (this.mode === 'prone' || this.mode === 'stand') this.stepBoard(dt, input)
    else {
      const drag = Math.exp(-dt * (this.mode === 'wipeout' ? 1.8 : 1))
      this.vx *= drag
      this.vz *= drag
      this.x += this.vx * dt
      this.z += this.vz * dt
      // Ride over: the board coasts round to point at the beach.
      if (this.mode === 'done' && this.rideTime > 0) this.heading = lerp(0.35, this.heading, Math.exp(-dt * 1.8))
    }
    this.y = this.height(this.x, this.z)
  }

  private stepWaves(dt: number) {
    for (const w of this.waves) {
      w.z += WAVE_SPEED * dt
      if (w.z < BREAK_Z) w.out = (w.z - BREAK_Z) * 0.7
      else {
        // The break starts gently, then runs in faster and slower sections.
        w.age += dt
        const base = lerp(1.6, 4.1, smoothstep(0, 3.5, w.age)) + w.fast * smoothstep(3, 6, w.age)
        w.out += (base + Math.sin(w.age * 0.9) * 1.3 * smoothstep(3, 5, w.age)) * dt
      }
    }
    this.waves = this.waves.filter((w) => w.z < FADE_END)
    this.nextWave -= dt
    if (this.nextWave <= 0) {
      this.spawn(-125)
      this.setCount++
      this.nextWave = this.setCount % 3 === 0 ? 20 : 11
    }
  }

  private stepSit(dt: number, input: Input) {
    this.arms = Math.min(1, this.arms + dt * 0.2)
    this.vx = lerp(this.vx, -input.steer * 1.3, 1 - Math.exp(-dt * 3))
    this.vz = -this.z * 0.3
    this.x += this.vx * dt
    this.z += this.vz * dt
    this.turn = 0
    for (const w of this.waves) {
      if (Math.abs(w.z - this.z) < 1 && openFace(w, this.x) < -2) {
        return this.wipeout('Caught inside. The wave broke right on you.')
      }
    }
    if (input.paddle) {
      this.heading = 0
      this.vx = this.vz = 0
      this.setMode('prone')
    }
  }

  private stepBoard(dt: number, input: Input) {
    const standing = this.mode === 'stand'
    this.turn = lerp(this.turn, input.steer, 1 - Math.exp(-dt * 7))
    this.heading += this.turn * (standing ? 1.7 : 0.8) * dt
    if (!standing) this.heading = clamp(this.heading, -0.9, 0.9)

    const e = 0.05
    const gx = (this.height(this.x + e, this.z) - this.height(this.x - e, this.z)) / (2 * e)
    const gz = (this.height(this.x, this.z + e) - this.height(this.x, this.z - e)) / (2 * e)
    const pull = -G / (1 + gx * gx + gz * gz)
    this.vx += gx * pull * dt
    this.vz += gz * pull * dt

    // Split velocity into along-the-board and sideways. The rail resists sideways
    // motion and turns most of it into forward speed, which is what carving does.
    const fx = Math.sin(this.heading)
    const fz = Math.cos(this.heading)
    let along = this.vx * fx + this.vz * fz
    let side = this.vx * fz - this.vz * fx
    const kept = side * Math.exp(-dt * (standing ? 7 : 4))
    if (along > 0) along = Math.sqrt(along * along + 0.8 * (side * side - kept * kept))
    side = kept

    const paddling = !standing && input.paddle && this.arms > 0 && this.modeTime > TURN_TIME
    if (paddling) {
      along += 1.9 * dt
      this.arms = Math.max(0, this.arms - dt / 6.5)
    } else if (!standing) this.arms = Math.min(1, this.arms + dt * 0.08)
    const drag = standing ? 0.15 * along + 0.02 * along * Math.abs(along) : 0.62 * along + 0.04 * along * Math.abs(along)
    along -= drag * dt

    this.vx = fx * along + fz * side
    this.vz = fz * along - fx * side
    this.x += this.vx * dt
    this.z += this.vz * dt
    this.slope = -(gx * fx + gz * fz)
    this.topSpeed = Math.max(this.topSpeed, standing ? this.speed : 0)

    const w = this.nearest
    if (!w) {
      if (this.z > FADE_START - 8) this.finish(MADE_IT)
      return
    }
    const u = this.z - w.z // metres in front of the crest
    const d = openFace(w, this.x)

    if (w.z > FADE_START + 6 && standing) return this.finish(MADE_IT)
    if (standing) this.stepRide(dt, u, d)
    else this.stepCatch(dt, input, u, d)
  }

  private stepCatch(dt: number, input: Input, u: number, d: number) {
    const onFace = u > -0.3 && u < 6 && this.slope > 0.2
    this.catchTimer = onFace && this.vz > WAVE_SPEED * 0.8 ? this.catchTimer + dt : 0
    if (this.catchTimer > 0.12) this.caught = true
    if (this.caught && u > 7) this.caught = false

    if (d < -2.5 && u > -1 && u < 1.8) {
      return this.wipeout(this.z > 5 ? 'Too far in. Start paddling later, so you meet it as it steepens.' : 'Too deep. The wave had already broken there.')
    }
    this.steepTimer = this.slope > 0.68 ? this.steepTimer + dt : 0
    if (this.steepTimer > 0.5) {
      return this.wipeout(this.caught ? 'Nosedive! Pop up as soon as it lifts you.' : 'Nosedive! You were too slow. Start paddling sooner.')
    }
    if (input.popUp) {
      if (!this.caught) return this.wipeout('Too early. Wait until the wave is carrying you.')
      this.steepTimer = this.slowTimer = 0
      return this.setMode('stand')
    }
    if (u < -2.2 && u > -6) {
      this.caught = false
      this.message =
        this.arms <= 0.02
          ? 'Your arms gave out. Start paddling a little later.'
          : 'It rolled under you. Start paddling a little sooner.'
      this.setMode('done')
    }
    // Stopped paddling with nothing close: sit back up.
    if (!input.paddle && u > 14 && this.modeTime > 1 && this.speed < 0.8) this.setMode('sit')
  }

  private stepRide(dt: number, u: number, d: number) {
    this.rideTime += dt
    this.rideDistance += this.speed * dt
    this.inBarrel = d < -0.4 && u < 2.7 && u > 0
    if (this.inBarrel) this.barrelTime += dt

    if (d < -4 && u < 3.2) return this.wipeout('The wave caught up with you. Stay ahead of the foam.')
    if (u < -0.9) return this.finish('Kicked out over the back.')
    this.steepTimer = this.slope > 0.98 ? this.steepTimer + dt : 0
    if (this.steepTimer > 0.8) return this.wipeout('Nosedive! Angle along the wave, not straight down.')
    this.slowTimer = this.speed < 2.6 ? this.slowTimer + dt : 0
    if (this.slowTimer > 0.9) this.finish('You ran out of wave. Stay close to the steep part.')
  }

  private finish(message: string) {
    if (message === MADE_IT) this.level++
    this.message = message
    this.caught = this.inBarrel = false
    this.setMode('done')
  }
}
