import { FollowCamera, VIEWS } from '../camera/FollowCamera'
import { Input, type Press } from '../core/Input'
import { clamp, damp, lerp } from '../core/math'
import { Pace } from '../core/pace'
import { setHud, useGame, useProgress, type Result } from '../core/store'
import { Sound } from '../audio/Sound'
import { OceanField } from '../ocean/OceanField'
import { Judge, type Card } from '../surf/Judge'
import { SurfPhysics, type Ride, type SurfEvent } from '../surf/SurfPhysics'
import type { Part } from '../surf/body'
import { Rider } from '../surf/Rider'
import { TROPICAL } from '../world/destinations'
import { DARES, heatOf, rankFor, type News } from './dares'
import { hintFor, TOO_FAR_IN } from './hints'
import { cueForScore, Kai, TRICKS, type Cue } from './kai'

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
  rider = new Rider(this.sea)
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
  readonly judge = new Judge()
  private kai = new Kai()
  private line = { text: '', until: 0 }
  private move = { text: '', until: 0 }
  private later: { cue: Cue; at: number }[] = []
  private scores: number[] = [] // of this visit

  constructor() {
    this.surf.onEvent = (e) => {
      this.report(e)
      for (const l of this.listeners) l(e)
    }
    this.judge.onMove = (m) => {
      this.move = { text: m.time ? `${TRICKS[m.trick]} ${m.time.toFixed(1)} s` : TRICKS[m.trick], until: this.time + 1.6 }
      this.hudAt = 0
      if (m.trick === 'barrel') this.shout('out')
      else if (m.trick === 'cutback' && m.points > 0.4) this.shout('cutback', 8)
      else if (m.points > 0.45) this.shout('turn', 8)
    }
    this.input.onPress((p) => this.press(p))
    Object.assign(globalThis, { game: this }) // handy in the console, and for browser checks
  }

  /** Gives the simulation the body of whoever is being drawn. */
  embody(body: Part[]) {
    this.rider = this.surf.loose = new Rider(this.sea, body)
  }

  on(l: (e: SurfEvent) => void) {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }

  start() {
    if (this.playing) return
    this.playing = true
    this.sound = new Sound()
    this.sound.resume()
    useGame.setState({ phase: 'playing' })
    this.toLineup()
    this.later.push({ cue: useProgress.getState().rides ? 'back' : 'welcome', at: this.time + 1.4 })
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
    else if (p === 'camera') this.follow.view = VIEWS[(VIEWS.indexOf(this.follow.view) + 1) % VIEWS.length]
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

    const { splashes } = this.rider
    splashes.length = 0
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
      this.judge.watch(surf, step)
    }
    if (!this.playing) return
    this.sound?.update(surf, this.judge.score)
    this.watchKai()
    // The hardest smack of the frame is the one you hear.
    const smack = Math.max(0, ...splashes.map((s) => s.speed * (0.4 + 6 * s.size)))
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
      this.shout(useProgress.getState().rides || this.rides > 1 ? 'stand' : 'first', 12)
      this.dared({ did: 'stand' })
    } else if (e.type === 'wipeout') {
      this.sound?.crash(this.surf.fall === 'foam' ? 1 : 0.6)
      if (e.ride) this.keep(e.message, e.ride, true)
      else this.say(e.message)
      this.later.push({ cue: this.surf.fall, at: this.time + (e.ride ? 2.2 : 1.2) })
    } else if (e.type === 'rideEnd') {
      const bigger = e.made && this.sea.level < 6
      if (e.made) this.sea.level++
      this.keep(e.message, e.ride, false, bigger)
    } else if (e.type === 'missed') {
      this.say(e.message)
      this.shout('late', 15)
    } else if (e.type === 'dive') {
      this.sound?.slap(0.7)
      this.later.push({ cue: 'dive', at: this.time + 2.8 })
      this.dared({ did: 'dive' })
    } else if (e.type === 'edge') this.say('A current is pulling you back into the bay.')
    this.hudAt = 0
  }

  private keep(title: string, ride: Ride, fell: boolean, bigger = false) {
    const card = this.judge.close(fell)
    this.scores.push(card.score)
    const heat = heatOf(this.scores)
    const { keepRide, keepHeat } = useProgress.getState()
    const longest = keepRide(ride.distance)
    const record = keepHeat(heat) && this.scores.length > 1
    const dare = this.dared({ card, distance: ride.distance, made: !fell, fell, heat })
    const parts = [`${Math.round(ride.distance)} m`, `${Math.round(ride.topSpeed * 3.6)} km/h`]
    if (card.turns) parts.push(card.turns === 1 ? '1 turn' : `${card.turns} turns`)
    if (card.barrel > 0.5) parts.push(`${card.barrel.toFixed(1)} s in the barrel`)
    const note = record ? `Your best two waves yet: ${heat.toFixed(1)}` : longest ? 'Your longest ride yet' : bigger ? 'The next waves are bigger and faster' : ''
    this.result = { card: { title, stats: parts.join(' · '), note, score: card.score, dare }, until: this.time + 7 }
    if (!fell) this.judgeAloud(card)
  }

  private judgeAloud(card: Card) {
    this.later.push({ cue: cueForScore(card), at: this.time + 0.7 })
  }

  /** Ticks off every dare that was. Returns the words of the hardest. */
  private dared(news: News) {
    const { dares, keepDare } = useProgress.getState()
    const won = DARES.filter((d) => !dares.includes(d.id) && d.done(news))
    if (!won.length) return ''
    won.forEach((d) => keepDare(d.id))
    const { text } = won.at(-1)!
    const count = dares.length + won.length
    const up = rankFor(count) !== rankFor(dares.length)
    this.sound?.chime()
    this.later.push({ cue: count === DARES.length ? 'legend' : up ? 'rank' : 'dare', at: this.time + 3.6 })
    // Standing up is not the end of a wave, nor is distance, so there is no card to put it on.
    if (!news.card) this.toast = { text: `Done: ${text}`, until: this.time + 3 }
    return text
  }

  private shout(cue: Cue, rest = 0) {
    const line = this.kai.say(cue, this.time, rest, (l) => this.sound?.lengthOf(l) ?? l.length * 0.06)
    if (!line) return
    this.line = { text: line, until: this.time + (this.sound?.lengthOf(line) ?? line.length * 0.06) + 0.9 }
    this.sound?.speak(line)
    this.hudAt = 0
  }

  /** What Kai sees happening. */
  private watchKai() {
    const { surf, rides } = this
    const { mode, wave: w } = surf
    const due = this.later.findIndex((l) => l.at < this.time)
    if (due >= 0) this.shout(this.later.splice(due, 1)[0].cue)
    const learning = useProgress.getState().dares.length < 5
    if (this.judge.inBarrel > 0.5) this.shout('tube', 12) // brushing under the lip is not worth a shout
    const good = surf.z < TOO_FAR_IN && !!w && w.face > -1 // a wave he could catch
    if (mode === 'prone' && surf.caught) this.shout('up', 5)
    else if ((mode === 'sit' || mode === 'prone') && surf.facing > 0.5 && good && w.ahead > 7 && w.ahead < 20 && surf.arms > 0.3 && !surf.paddling) this.shout('paddle', 9)
    else if (mode === 'sit' && surf.facing < -0.2 && good && w.ahead > 14 && w.ahead < 42 && learning) this.shout('turnround', 18)
    else if (surf.arms < 0.04) this.shout('tired', 60)
    else if (mode === 'wade' || (mode === 'sit' && surf.z > TOO_FAR_IN)) this.shout('shore', 60)
    else if (mode === 'sit' && !(w && w.ahead < 60) && this.kai.quiet(this.time) > 9 && rides < 30) this.shout('wait', 26)
  }

  private say(text: string) {
    this.toast = { text, until: this.time + 4 }
  }

  private showHud() {
    const { surf } = this
    const riding = surf.mode === 'stand'
    if (riding) this.dared({ distance: surf.ride.distance })
    if (this.result && this.time > this.result.until) this.result = undefined
    const toast = this.time < this.toast.until ? this.toast.text : ''
    const { hint, urgent } = hintFor(surf, this.rides)
    setHud({
      hint: (toast || this.result) && !urgent ? '' : hint, urgent, toast: urgent ? '' : toast,
      arms: surf.mode === 'prone' || (surf.mode === 'sit' && surf.arms < 0.98) ? Math.round(surf.arms * 50) / 50 : undefined,
      speed: riding ? Math.round(surf.speed * 3.6) : undefined,
      distance: riding ? Math.round(surf.ride.distance) : 0,
      result: this.result?.card,
      score: riding ? this.judge.score : undefined,
      move: riding && this.time < this.move.until ? this.move.text : '',
      kai: this.time < this.line.until ? this.line.text : '',
    })
  }
}
