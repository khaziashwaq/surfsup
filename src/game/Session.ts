import { FollowCamera, VIEWS } from '../camera/FollowCamera'
import { Input, type Press } from '../core/Input'
import { clamp, damp, lerp } from '../core/math'
import { Pace } from '../core/pace'
import { setHud, useGame, useProgress, type Banner, type Result } from '../core/store'
import { Sound } from '../audio/Sound'
import { OceanField } from '../ocean/OceanField'
import { Judge, type Card } from '../surf/Judge'
import { Sharks, type SharkEvent } from '../surf/Sharks'
import { SurfPhysics, type Ride, type SurfEvent } from '../surf/SurfPhysics'
import type { Part } from '../surf/body'
import { Rider } from '../surf/Rider'
import { TROPICAL } from '../world/destinations'
import { DARES, heatOf, rankFor, type News } from './dares'
import { hintFor, TOO_FAR_IN } from './hints'
import { cueForScore, Kai, TRICKS, type Cue } from './kai'
import { BONUS, Campaign, type Level } from './levels'

const STEP = 1 / 120
/** Going straight to the next wave, it is this far out: long enough to look round, too short to get bored. */
const NEXT_WAVE = -48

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
  readonly sharks = new Sharks(this.sea)
  campaign = new Campaign()
  rider = new Rider(this.sea)
  playing = false
  /** Real seconds, for the camera and ripples. */
  time = 0
  real = 0
  /** Which way the lens looks. The sound comes from there. */
  ears = 0
  /** Strides taken on the beach. The drawing of him counts them. */
  gait = 0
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
  private banner: { show: Banner; until: number } | undefined
  private combo = 0 // good things done on this wave
  private bomb = false // this wave is a giant
  private seen = 0 // the last giant Kai pointed out
  /** When he last pushed a shark away, and where it was: for the arm that did it. */
  readonly shove = { at: -9, x: 0, z: 0 }

  constructor() {
    this.surf.onEvent = (e) => {
      this.report(e)
      for (const l of this.listeners) l(e)
    }
    this.sharks.onEvent = (e) => this.shark(e)
    this.judge.onMove = (m) => {
      this.cheer(m.time ? `${TRICKS[m.trick]} ${m.time.toFixed(1)} s` : TRICKS[m.trick])
      if (m.trick === 'barrel') this.shout('out')
      else if (m.trick === 'air') this.shout('turn', 5)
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
    const { rides, level, points } = useProgress.getState()
    this.campaign = new Campaign(level, points)
    this.conditions(this.campaign.now)
    this.toBeach()
    this.later.push({ cue: rides ? 'back' : 'welcome', at: this.time + 1.4 }, { cue: 'run', at: this.time + 7 })
  }

  /** Begins again from the first level. Rides, dares and records are kept. */
  restart() {
    useProgress.getState().keepLevel(1, 0)
  }

  private conditions(level: Level) {
    this.sea.mood = { big: level.big, quick: level.quick, bombs: level.bombs }
    this.sharks.set(level.sharks, level.nerve, this.surf)
  }

  /** Something good happened on this wave. Each one in a row sounds a note higher. */
  private cheer(text: string) {
    this.sound?.note(this.combo++)
    this.move = { text, until: this.time + 1.6 }
    this.hudAt = 0
  }

  private show(show: Banner, seconds: number) {
    this.banner = { show, until: this.time + seconds }
    this.hudAt = 0
  }

  /** Keeps what he has earned, and changes the day if that was enough for a new level. */
  private levelled(up: Level | undefined) {
    const { campaign } = this
    useProgress.getState().keepLevel(campaign.level, campaign.points)
    if (!up) return false
    this.show({ over: `Level ${campaign.level}`, title: up.name, text: up.news, good: true }, 5.5)
    this.conditions(up)
    this.sound?.fanfare()
    this.later.push({ cue: 'level', at: this.time + 1.6 })
    return true
  }

  private lost() {
    const { campaign } = this
    useProgress.getState().keepLevel(campaign.level, campaign.points)
    this.show({ over: 'Out of boards', title: 'One more try', text: `${campaign.now.name} starts again, with three new boards.`, good: false }, 5)
    this.sound?.sorry()
    this.later.push({ cue: 'lost', at: this.time + 1.6 })
  }

  private shark({ type, shark, gap }: SharkEvent) {
    const { campaign, surf } = this
    if (type === 'circling') this.shout('shark', 10)
    else if (type === 'charge') this.shout('charge')
    else if (type === 'bored') this.later.push({ cue: 'bored', at: this.time + 1.5 })
    else if (type === 'shoved') {
      Object.assign(this.shove, { at: this.time, x: shark.x, z: shark.z })
      this.sound?.slap(1)
      this.shout('shoved')
      this.cheer(`Shark pushed away +${BONUS.shoved}`)
      this.levelled(campaign.earn(BONUS.shoved))
    } else if (type === 'past') {
      campaign.bonus(BONUS.close)
      this.cheer(`Shark passed at ${gap!.toFixed(1)} m +${BONUS.close}`)
      this.shout('close')
    } else if (type === 'hit') {
      const riding = surf.mode === 'stand'
      surf.knock('A shark knocked you off')
      // On a wave, the ride pays for the fall. Waiting for one, there is no ride.
      if (!riding && campaign.knocked()) this.lost()
    }
    this.hudAt = 0
  }

  /** A foot coming down on the beach. */
  footfall() {
    this.sound?.step(Math.max(0, this.surf.bottom), clamp(this.surf.speed / 5, 0.2, 1))
  }

  /** A hand going into the water. */
  stroke() {
    this.sound?.slap(0.3)
  }

  /** Straight back out, facing the beach, with a wave on its way. */
  toLineup() {
    this.surf.toLineup()
    this.surf.heading = 0
    this.sea.freshen(this.surf.x, NEXT_WAVE)
    this.arrive()
  }

  toBeach() {
    this.surf.toBeach()
    this.arrive()
  }

  private arrive() {
    this.sharks.scatter(this.surf)
    this.follow.cut(this.surf)
    this.result = undefined
    this.pop = this.spin = false
    this.later = this.later.filter((l) => l.cue !== 'run')
    useGame.setState((s) => ({ fade: s.fade + 1 }))
  }

  /** Whether the ride or the fall is over, and there is nothing to do but go again. */
  private get finished() {
    const { mode, modeTime } = this.surf
    return mode === 'done' || (mode === 'wipeout' && modeTime > 1.2) || mode === 'climb'
  }

  private press(p: Press) {
    if (p === 'stats') return useGame.setState((s) => ({ stats: !s.stats }))
    if (!this.playing) {
      if (p === 'pop' || p === 'next') this.start()
      return
    }
    if (p === 'pop') {
      if (this.finished) this.toLineup()
      else if (!this.sharks.shove(this.surf)) this.pop = true
    }
    else if (p === 'spin') this.spin = true
    else if (p === 'camera') this.follow.view = VIEWS[(VIEWS.indexOf(this.follow.view) + 1) % VIEWS.length]
    else if (p === 'next') this.surf.mode !== 'stand' && !this.surf.caught && this.toLineup()
    else if (p === 'beach') this.toBeach()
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
    this.slow = lerp(this.slow, lifted ? 0.72 : 1, damp(5, this.real))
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
      this.sharks.step(step, surf)
    }
    if (!this.playing) return
    this.sound?.update(surf, this.judge.score, this.ears)
    this.sound?.danger(this.sharks.threat(surf))
    const { hunter } = this.sharks
    this.follow.menace = hunter && !surf.caught ? { x: hunter.x, z: hunter.z, coming: hunter.state === 'charge' } : undefined
    this.watchKai()
    // The hardest smack of the frame is the one you hear.
    let smack = 0
    for (const s of splashes) smack = Math.max(smack, s.speed * (0.4 + 6 * s.size))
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
      this.combo = 0
      this.bomb = !!this.breaker?.bomb
      this.sound?.slap(0.8)
      this.shout(useProgress.getState().rides || this.rides > 1 ? 'stand' : 'first', 12)
      this.dared({ did: 'stand' })
    } else if (e.type === 'wipeout') {
      this.sound?.crash(this.surf.fall === 'foam' ? 1 : 0.6)
      if (e.ride) this.keep(e.message, e.ride, true)
      else this.say(e.message)
      this.later.push({ cue: this.surf.fall === 'shark' ? 'bitten' : this.surf.fall, at: this.time + (e.ride ? 2.2 : 1.2) })
    } else if (e.type === 'rideEnd') {
      this.keep(e.message, e.ride, false)
    } else if (e.type === 'missed') {
      this.say(e.message)
      this.shout('late', 15)
    } else if (e.type === 'launch') this.sound?.slap(0.45)
    else if (e.type === 'land') this.sound?.land(clamp(e.hard / 7, 0.25, 1))
    else if (e.type === 'leap') this.sound?.crash(0.4)
    else if (e.type === 'dive') {
      this.sound?.slap(0.7)
      this.later.push({ cue: 'dive', at: this.time + 2.8 })
      this.dared({ did: 'dive' })
    } else if (e.type === 'edge') this.say('A current is pulling you back into the bay.')
    this.hudAt = 0
  }

  private keep(title: string, ride: Ride, fell: boolean) {
    const card = this.judge.close(fell)
    this.scores.push(card.score)
    const heat = heatOf(this.scores)
    const { keepRide, keepHeat } = useProgress.getState()
    const longest = keepRide(ride.distance)
    const record = keepHeat(heat) && this.scores.length > 1
    const dare = this.dared({ card, distance: ride.distance, made: !fell, fell, heat })
    const parts = [`${Math.round(ride.distance)} m`, `${Math.round(ride.topSpeed * 3.6)} km/h`]
    if (card.turns) parts.push(card.turns === 1 ? '1 turn' : `${card.turns} turns`)
    if (card.air) parts.push(`${card.air.toFixed(1)} s in the air`)
    if (card.barrel > 0.5) parts.push(`${card.barrel.toFixed(1)} s in the barrel`)
    const note = record ? `Your best two waves yet: ${heat.toFixed(1)}` : longest ? 'Your longest ride yet' : ''
    const { won, times, doubled, up, out } = this.campaign.ride(card.score, this.bomb, fell)
    const how = [times > 1 ? `streak ×${times}` : '', doubled ? 'giant ×2' : '', fell ? 'fell' : ''].filter(Boolean).join(', ')
    this.result = { card: { title, stats: parts.join(', '), note, score: card.score, dare, points: `+${won} points${how ? ` (${how})` : ''}` }, until: this.time + 9 }
    if (out) this.lost()
    else if (!this.levelled(up) && !fell) this.campaign.streak === 3 ? this.later.push({ cue: 'streak', at: this.time + 0.7 }) : this.judgeAloud(card)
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
    this.campaign.bonus(BONUS.dare * won.length)
    const { text } = won.at(-1)!
    const count = dares.length + won.length
    const up = rankFor(count) !== rankFor(dares.length)
    this.sound?.chime()
    this.later.push({ cue: count === DARES.length ? 'legend' : up ? 'rank' : 'dare', at: this.time + 3.6 })
    // Standing up is not the end of a wave, nor is distance, so there is no card to put it on.
    if (!news.card) this.toast = { text: `Dare done: ${text}`, until: this.time + 3 }
    return text
  }

  private shout(cue: Cue, rest = 0) {
    const line = this.kai.say(cue, this.time, rest, (l) => this.sound?.lengthOf(l) ?? l.length * 0.06)
    if (!line) return
    this.line = { text: line, until: this.time + (this.sound?.lengthOf(line) ?? line.length * 0.06) + 0.9 }
    this.sound?.speak(line)
    this.hudAt = 0
  }

  /** The wave he is on, or the next one, as the sea knows it. */
  private get breaker() {
    const id = this.surf.wave?.id
    return id === undefined ? undefined : this.sea.breakers.find((b) => b.id === id)
  }

  /** What Kai sees happening. */
  private watchKai() {
    const { surf, rides } = this
    const { mode, wave: w } = surf
    const due = this.later.findIndex((l) => l.at < this.time)
    if (due >= 0) this.shout(this.later.splice(due, 1)[0].cue)
    const learning = useProgress.getState().dares.length < 5
    const giant = this.breaker
    if (giant?.bomb && giant.id !== this.seen && w && w.ahead < 45 && w.ahead > 12 && (mode === 'sit' || mode === 'prone')) {
      this.seen = giant.id
      this.shout('bomb')
      this.toast = { text: 'A giant! It pays double', until: this.time + 3.5 }
    }
    if (mode === 'stand' && this.sharks.all.some((s) => s.state === 'cross' && s.time < 0.3)) this.shout('ahead', 6)
    if (this.sharks.hunter) return
    if (this.judge.inBarrel > 0.5) this.shout('tube', 12) // brushing under the lip is not worth a shout
    const good = surf.z < TOO_FAR_IN && !!w && w.face > -1 // a wave he could catch
    if (mode === 'prone' && surf.caught) this.shout('up', 5)
    else if ((mode === 'sit' || mode === 'prone') && surf.facing > 0.5 && good && w.ahead > 7 && w.ahead < 20 && surf.arms > 0.3 && !surf.paddling) this.shout('paddle', 9)
    else if (mode === 'sit' && surf.facing < -0.2 && good && w.ahead > 14 && w.ahead < 42 && learning) this.shout('turnround', 18)
    else if (surf.arms < 0.04) this.shout('tired', 60)
    else if ((mode === 'wade' && rides > 0) || (mode === 'sit' && surf.z > TOO_FAR_IN)) this.shout('shore', 60)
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
    const { hint, urgent } = hintFor(surf, this.rides, this.sharks)
    const { campaign: c, sharks } = this
    const hunter = sharks.hunter
    setHud({
      hint: (toast || this.result) && !urgent ? '' : hint, urgent, toast: urgent ? '' : toast,
      arms: surf.mode === 'prone' || (surf.mode === 'sit' && surf.arms < 0.98) ? Math.round(surf.arms * 50) / 50 : undefined,
      speed: riding ? Math.round(surf.speed * 3.6) : undefined,
      distance: riding ? Math.round(surf.ride.distance) : 0,
      result: this.result?.card,
      score: riding ? this.judge.score : undefined,
      move: riding && this.time < this.move.until ? this.move.text : '',
      kai: this.time < this.line.until ? this.line.text : '',
      level: c.level, name: c.now.name, points: c.points, need: c.now.need, boards: c.now.boards ? c.boards : 0, times: c.times,
      worth: riding ? c.worth(this.judge.score, this.bomb) : undefined,
      banner: this.banner && this.time < this.banner.until ? this.banner.show : undefined,
      danger: hunter ? (hunter.state === 'charge' ? 2 : 1) : 0,
      next: riding || surf.caught ? '' : this.finished || this.result ? 'Next wave' : surf.mode === 'wade' ? 'Skip to the line-up' : '',
    })
  }
}
