import { FollowCamera } from '../camera/FollowCamera'
import { Input, type Press } from '../core/Input'
import { clamp, damp, lerp } from '../core/math'
import { Pace } from '../core/pace'
import { setHud, useGame, useProgress, type Result } from '../core/store'
import { Sound } from '../audio/Sound'
import { OceanField } from '../ocean/OceanField'
import { SurfPhysics, type SurfEvent } from '../surf/SurfPhysics'
import type { Tumble } from '../surf/Tumble'
import { TROPICAL } from '../world/destinations'
import { hintFor } from './hints'

const STEP = 1 / 120

/**
 * One visit to one surf spot. Owns the systems and moves them on in a fixed order; knows nothing about drawing.
 * The React components in this folder read from it every frame.
 */
export class Session {
  readonly place = TROPICAL
  readonly input = new Input()
  readonly sea = new OceanField(this.place.swells, this.place.surf)
  readonly surf = new SurfPhysics(this.sea, this.place)
  readonly follow = new FollowCamera()
  tumble!: Tumble
  playing = false
  /** Real seconds, for the camera and ripples. */
  time = 0
  real = 0
  /** Game seconds this frame: shorter while a wave picks him up. */
  dt = 0

  private sound: Sound | undefined
  private listeners = new Set<(e: SurfEvent) => void>()
  private pace = new Pace()
  private slow = 1
  private pop = false
  private spin = false
  private result: { card: Result; until: number } | undefined
  private toast = { text: '', until: 0 }
  private hudAt = 0
  private smacked = 0
  private rides = 0

  constructor() {
    this.surf.onEvent = (e) => {
      this.report(e)
      for (const l of this.listeners) l(e)
    }
    this.input.onPress((p) => this.press(p))
    Object.assign(globalThis, { game: this }) // handy in the console, and for browser checks
  }

  /** Loads the rigid-body engine, which is large, in a file of its own. */
  async prepare() {
    const { Tumble } = await import('../surf/Tumble')
    this.tumble = this.surf.loose = await Tumble.load(this.sea)
    this.tumble.rehearse(this.surf)
  }

  on(l: (e: SurfEvent) => void) {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }

  start() {
    if (this.playing || !this.tumble) return
    this.playing = true
    this.sound = new Sound()
    this.sound.resume()
    useGame.setState({ phase: 'playing' })
    this.toLineup()
  }

  /** A hand going into the water. */
  stroke() {
    this.sound?.slap(0.3)
  }

  toLineup() {
    this.surf.toLineup()
    this.sea.freshen(this.surf.x)
    this.follow.cut(this.surf)
    this.result = undefined
    useGame.setState((s) => ({ fade: s.fade + 1 }))
  }

  private press(p: Press) {
    if (p === 'stats') return useGame.setState((s) => ({ stats: !s.stats }))
    if (!this.playing) {
      if (p === 'pop') this.start()
      return
    }
    if (p === 'pop') this.pop = true
    else if (p === 'spin') this.spin = true
    else if (p === 'camera') this.follow.view = this.follow.view === 'follow' ? 'channel' : 'follow'
    else if (p === 'lineup') this.toLineup()
    else if (p === 'mute' && this.sound) {
      this.sound.muted = !this.sound.muted
      useGame.setState({ muted: this.sound.muted })
    }
  }

  /** Advances the sea, then the surfer on it. Steps are short, and end exactly on the frame, so nothing judders. */
  advance(delta: number) {
    const { surf, sea, input } = this
    this.real = clamp(this.pace.next(delta), 1e-4, 0.1) // never zero: some things divide by it
    this.time += this.real
    // Time stretches for a moment as the wave picks you up.
    const lifted = this.playing && surf.mode === 'prone' && surf.caught
    this.slow = lerp(this.slow, lifted ? 0.45 : 1, damp(lifted ? 10 : 6, this.real))
    this.dt = this.real * this.slow

    const { splashes } = this.tumble ?? {}
    if (splashes) splashes.length = 0
    const steps = Math.max(1, Math.round(this.dt / STEP))
    const step = this.dt / steps
    for (let i = 0; i < steps; i++) {
      sea.step(step, this.playing ? surf.x : 0)
      if (!this.playing) continue
      const { pop, spin } = this
      this.pop = this.spin = false
      surf.step(step, {
        paddle: input.is('forward'), steer: Number(input.is('left')) - Number(input.is('right')),
        pop, spin, stall: input.is('back'),
      })
    }
    if (!this.playing) return
    this.sound?.update(surf)
    // The hardest smack of the frame is the one you hear.
    const smack = Math.max(0, ...(splashes ?? []).map((s) => s.speed * (0.4 + 6 * s.size)))
    if (smack > 1.5 && this.time > this.smacked) {
      this.smacked = this.time + 0.09
      this.sound?.slap(clamp(smack / 7, 0.15, 1))
    }
    if (this.time > this.hudAt) {
      this.hudAt = this.time + 0.1
      this.showHud()
    }
  }

  private report(e: SurfEvent) {
    if (e.type === 'stand') {
      this.rides++
      this.result = undefined
      this.sound?.slap(0.8)
    } else if (e.type === 'wipeout') {
      this.sound?.crash(this.surf.fall === 'foam' ? 1 : 0.6)
      if (e.ride) this.keep(e.message, e.ride)
      else this.say(e.message)
    } else if (e.type === 'rideEnd') {
      const bigger = e.made && this.sea.level < 6
      if (e.made) this.sea.level++
      this.keep(e.message, e.ride, bigger)
    } else if (e.type === 'missed') this.say(e.message)
    else if (e.type === 'dive') this.sound?.slap(0.7)
    else if (e.type === 'edge') this.say('A current is pulling you back into the bay.')
    this.hudAt = 0
  }

  private keep(title: string, ride: { time: number; distance: number; topSpeed: number; barrel: number }, bigger = false) {
    const record = useProgress.getState().keepRide(ride.distance)
    const barrel = ride.barrel > 0.3 ? ` · ${ride.barrel.toFixed(1)} s in the barrel` : ''
    const stats = `${Math.round(ride.distance)} m · top speed ${Math.round(ride.topSpeed * 3.6)} km/h${barrel}`
    this.result = { card: { title, stats, note: record ? 'Your longest ride yet' : bigger ? 'The next waves are bigger and faster' : '' }, until: this.time + 6 }
  }

  private say(text: string) {
    this.toast = { text, until: this.time + 4 }
  }

  private showHud() {
    const { surf } = this
    const riding = surf.mode === 'stand'
    if (this.result && this.time > this.result.until) this.result = undefined
    const toast = this.time < this.toast.until ? this.toast.text : ''
    const { hint, urgent } = hintFor(surf, this.rides)
    setHud({
      hint: (toast || this.result) && !urgent ? '' : hint, urgent, toast: urgent ? '' : toast,
      arms: surf.mode === 'prone' || (surf.mode === 'sit' && surf.arms < 0.98) ? Math.round(surf.arms * 50) / 50 : undefined,
      speed: riding ? Math.round(surf.speed * 3.6) : undefined,
      distance: riding ? Math.round(surf.ride.distance) : 0,
      result: this.result?.card,
    })
  }
}
