import { clamp, smoothstep } from '../core/math'
import type { SurfPhysics } from '../surf/SurfPhysics'
import music from './music.json'
import voice from './voice.json'

/** Where each of Kai's lines is in voice.m4a: from, and how long, in seconds. */
const LINES: Record<string, number[]> = voice
/** Each tune plays from its beginning, then goes round and round from here, for so long, in seconds. */
const TUNES: Record<string, { from: number; long: number }> = music

const fetched = new Map<string, Promise<ArrayBuffer>>()
/** Starts the downloads early; nothing waits for them. */
export function loadSounds(url: (name: string) => string) {
  for (const n of ['surf', 'rush', 'wind', 'birds', 'crash', 'slap', 'voice', 'waiting', 'riding']) {
    const file = fetch(url(`${n}.m4a`)).then((r) => r.arrayBuffer())
    file.catch(() => {}) // no sound is better than no game
    fetched.set(n, file)
  }
}

/** The sea and everything in it are recordings of the real thing. The music and Kai's voice are made by tools/build-music.py and build-voice.py. */
export class Sound {
  private ctx = new AudioContext()
  private master = this.ctx.createGain()
  private filter = this.ctx.createBiquadFilter()
  private bed = this.ctx.createGain() // everything but Kai
  private mouth = this.ctx.createBiquadFilter()
  private spoken: AudioBuffer | undefined
  private speaking: AudioBufferSourceNode | undefined
  private loops: Record<string, { gain: GainNode; pan: StereoPannerNode; src: () => AudioBufferSourceNode | undefined; start: (at: number) => void }> = {}
  private rode = false
  private takes: Record<string, { buffer: AudioBuffer; length: number; last: number }> = {}
  private broke = -1 // the last wave heard breaking
  muted = false

  constructor() {
    const { ctx } = this
    const limit = ctx.createDynamicsCompressor() // only catches the loudest crashes
    limit.threshold.value = -6
    limit.ratio.value = 12
    this.filter.type = 'lowpass'
    this.filter.frequency.value = 6000
    this.filter.connect(this.bed).connect(limit).connect(this.master).connect(ctx.destination)
    // A voice across open water: no bass to it, and a little of it comes back off the cliffs.
    this.mouth.type = 'highpass'
    this.mouth.frequency.value = 170
    const cliff = ctx.createDelay()
    const far = ctx.createGain()
    cliff.delayTime.value = 0.19
    far.gain.value = 0.1
    this.mouth.connect(limit)
    this.mouth.connect(cliff).connect(far).connect(limit)
    const parts = [
      this.loop('sea', 'surf', 1),
      this.loop('roar', 'surf', 0.72, 23), // the same sea, slower and deeper: white water close by
      this.loop('rush', 'rush', 1.35),
      this.loop('wind', 'wind', 1),
      this.loop('birds', 'birds', 1),
      this.tune('waiting'),
      this.tune('riding'),
      this.decode('voice').then((b) => void (this.spoken = b)),
      this.cut('crash', 5),
      this.cut('slap', 1),
    ]
    // A recording that will not load is left out; the rest still play.
    for (const p of parts) p.catch((e) => console.warn('A sound is missing:', e))
  }

  private async decode(name: string) {
    return this.ctx.decodeAudioData((await fetched.get(name)!).slice(0))
  }

  private async cut(name: string, length: number) {
    this.takes[name] = { buffer: await this.decode(name), length, last: -1 }
  }

  /** Lays the end of a recording over its beginning, so that it can go round without a seam. */
  private async loop(name: string, file: string, rate: number, from = 0) {
    const { ctx } = this
    const raw = await this.decode(file)
    const sr = raw.sampleRate
    const pad = Math.round(0.06 * sr) // the encoder leaves a little silence at both ends
    const fade = Math.round(1.6 * sr)
    const n = raw.length - 2 * pad - fade
    const buffer = ctx.createBuffer(raw.numberOfChannels, n, sr)
    for (let c = 0; c < raw.numberOfChannels; c++) {
      const a = raw.getChannelData(c).subarray(pad)
      const b = buffer.getChannelData(c)
      b.set(a.subarray(0, n))
      for (let i = 0; i < fade; i++) {
        const t = (i / fade) * (Math.PI / 2)
        b[i] = a[i] * Math.sin(t) + a[n + i] * Math.cos(t)
      }
    }
    this.round(name, buffer, rate, 0, n / sr, from)
  }

  /** The music: from the top, then round. */
  private async tune(name: string) {
    this.round(name, await this.decode(name), 1, TUNES[name].from, TUNES[name].long)
  }

  /** Round and round, silent until its level is raised. */
  private round(name: string, buffer: AudioBuffer, rate: number, first: number, long: number, from = 0) {
    const { ctx } = this
    const gain = ctx.createGain()
    gain.gain.value = 0
    const pan = ctx.createStereoPanner()
    gain.connect(pan).connect(this.filter)
    let src: AudioBufferSourceNode | undefined
    const start = (at: number) => {
      src?.stop()
      src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      src.loopStart = first
      src.loopEnd = first + long
      src.playbackRate.value = rate
      src.connect(gain)
      src.start(0, at)
    }
    start(from)
    this.loops[name] = { gain, pan, src: () => src, start }
  }

  /** One of several takes, never the same twice running, and never quite the same pitch. */
  private play(name: string, volume: number, rate = 1, side = 0) {
    const t = this.takes[name]
    if (!t) return
    const count = Math.round(t.buffer.duration / t.length)
    t.last = (t.last + 1 + Math.floor(Math.random() * (count - 1))) % count
    const src = this.ctx.createBufferSource()
    const gain = this.ctx.createGain()
    src.buffer = t.buffer
    src.playbackRate.value = rate * (0.96 + Math.random() * 0.08)
    gain.gain.value = volume * (0.85 + Math.random() * 0.3)
    const pan = this.ctx.createStereoPanner()
    pan.pan.value = side
    src.connect(gain).connect(pan).connect(this.filter)
    src.start(0, t.last * t.length + 0.03, t.length - 0.06)
  }

  private level(name: string, to: number, time: number) {
    this.loops[name]?.gain.gain.setTargetAtTime(to, this.ctx.currentTime, time)
  }

  resume() {
    void this.ctx.resume()
  }

  /** A hand or a board meeting the water. */
  slap(hard: number) {
    this.play('slap', hard, 1.25 - 0.45 * hard)
  }

  crash(hard: number) {
    this.play('crash', hard, 1.05 - 0.2 * hard)
  }

  /** Board and rider coming down together: the crack of the deck, and the weight behind it. */
  land(hard: number) {
    this.play('slap', 0.5 + 0.5 * hard, 0.85)
    this.play('crash', 0.55 * hard, 1.3)
    this.tone(95, this.ctx.currentTime, 0.22, 0.35 * hard, 42)
  }

  lengthOf(line: string) {
    return LINES[line]?.[1]
  }

  /** Kai says it, over whatever Kai was saying. The sea and the music make room. */
  speak(line: string) {
    const at = LINES[line]
    if (!at || !this.spoken) return
    this.speaking?.stop()
    const src = (this.speaking = this.ctx.createBufferSource())
    src.buffer = this.spoken
    // Shouted over a wave, called across quiet water.
    const volume = this.ctx.createGain()
    volume.gain.value = this.rode ? 0.95 : 0.48
    src.connect(volume).connect(this.mouth)
    src.start(0, at[0], at[1])
    const t = this.ctx.currentTime
    this.bed.gain.cancelScheduledValues(t)
    this.bed.gain.setTargetAtTime(0.55, t, 0.06)
    this.bed.gain.setTargetAtTime(1, t + at[1], 0.35)
  }

  /** Three notes up: a dare done. */
  chime() {
    const t = this.ctx.currentTime + 0.05
    ;[659.3, 830.6, 987.8].forEach((f, i) => {
      for (const [mult, loud] of [[1, 0.16], [2.76, 0.035]]) {
        const o = this.ctx.createOscillator()
        const g = this.ctx.createGain()
        o.frequency.value = f * mult
        g.gain.setValueAtTime(0, t + i * 0.09)
        g.gain.linearRampToValueAtTime(loud, t + i * 0.09 + 0.006)
        g.gain.exponentialRampToValueAtTime(0.0005, t + i * 0.09 + 1.1 / mult)
        o.connect(g).connect(this.bed)
        o.start(t + i * 0.09)
        o.stop(t + i * 0.09 + 1.2)
      }
    })
  }

  private tone(f: number, at: number, long: number, loud: number, to = f, type: OscillatorType = 'sine') {
    const o = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    o.type = type
    o.frequency.setValueAtTime(f, at)
    o.frequency.exponentialRampToValueAtTime(to, at + long * 0.6)
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(loud, at + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0005, at + long)
    o.connect(g).connect(this.master)
    o.start(at)
    o.stop(at + long + 0.05)
  }

  /** One bright note, higher for each good thing in a row. */
  note(nth: number) {
    const scale = [0, 2, 4, 7, 9]
    const f = 523.25 * 2 ** ((scale[nth % 5] + 12 * Math.min(2, Math.floor(nth / 5))) / 12)
    const t = this.ctx.currentTime + 0.01
    this.tone(f, t, 0.5, 0.12)
    this.tone(f * 2.01, t, 0.25, 0.04)
  }

  /** A new level. */
  fanfare() {
    const t = this.ctx.currentTime + 0.05
    ;[523.25, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => {
      const last = i === 4 ? 2.2 : 0.7
      this.tone(f, t + i * 0.11, last, 0.13)
      this.tone(f * 1.5, t + i * 0.11, last * 0.6, 0.05, f * 1.5, 'triangle')
    })
    this.tone(130.8, t + 0.44, 1.8, 0.2, 130.8, 'triangle')
  }

  /** Two notes down: the last board has gone. */
  sorry() {
    const t = this.ctx.currentTime + 0.05
    this.tone(392, t, 0.6, 0.12, 380, 'triangle')
    this.tone(261.6, t + 0.24, 1.2, 0.14, 246, 'triangle')
  }

  /** His heart in his ears. 0 is calm; towards 1 it comes faster and louder. */
  danger(threat: number) {
    const t = this.ctx.currentTime
    if (threat < 0.05) return void (this.beat = Math.max(this.beat, t + 0.15))
    if (t < this.beat) return
    this.beat = t + 1.15 - 0.72 * threat
    const loud = 0.28 + 0.4 * threat
    this.tone(88, t, 0.24, loud, 40)
    this.tone(74, t + 0.17 - 0.05 * threat, 0.3, loud * 0.75, 36)
  }
  private beat = 0

  /** A bare foot on sand, or in a few centimetres of water. */
  step(deep: number, hard: number) {
    if (deep > 0.03) return this.play('slap', 0.1 + 0.25 * hard * Math.min(1, deep * 4 + 0.3), 1.35)
    const { ctx } = this
    if (!this.hiss) {
      this.hiss = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate)
      const d = this.hiss.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    }
    const src = ctx.createBufferSource()
    const g = ctx.createGain()
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.frequency.value = 620 + Math.random() * 260
    f.Q.value = 0.7
    src.buffer = this.hiss
    const t = ctx.currentTime
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(0.1 + 0.16 * hard, t + 0.012)
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.15)
    src.connect(f).connect(g).connect(this.filter)
    src.start(t, Math.random() * 0.3, 0.17)
  }
  private hiss: AudioBuffer | undefined

  /** `ears` is the way the listener faces, in radians, so that the wave is heard from the side it is on. */
  update(surf: SurfPhysics, score: number, ears: number) {
    const { ctx } = this
    const t = ctx.currentTime
    const w = surf.wave
    const near = w ? Math.exp(-Math.abs(w.ahead) / 14) : 0
    const pocket = w ? 1 - smoothstep(0, 9, w.face) : 0
    const riding = surf.mode === 'stand'
    const lifted = surf.mode === 'prone' && surf.caught
    const under = surf.under > 0.4
    const { aloft } = surf
    // Which side the white water is on, for someone looking that way. Close to it, or under it, it is all around.
    const wide = smoothstep(-3, 5, w?.face ?? 9)
    const side = w ? w.side * Math.cos(ears) * 0.75 * wide * (under ? 0 : 1) : 0
    this.loops.roar?.pan.pan.setTargetAtTime(side, t, 0.15)
    // A rail biting hard hisses higher than a board running flat.
    this.loops.rush?.src()?.playbackRate.setTargetAtTime(1.1 + 0.035 * surf.speed + 0.22 * Math.abs(surf.turn), t, 0.08)
    this.loops.wind?.src()?.playbackRate.setTargetAtTime(0.85 + 0.04 * surf.speed + (aloft ? 0.2 : 0), t, 0.2)
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, 0.05)
    this.level('sea', 0.75, 0.3)
    this.level('roar', near * (0.8 + 0.85 * pocket) * (under ? 1.6 : 1), 0.15)
    this.level('rush', aloft ? 0 : under ? 0.25 : clamp((surf.speed - 1.2) * 0.06, 0, 0.5) * (1 + 0.9 * Math.abs(surf.turn)), aloft ? 0.03 : 0.08)
    this.level('wind', riding ? clamp((surf.speed - 3) * 0.09, 0, 0.55) * (aloft ? 1.35 : 1) : 0.10, aloft ? 0.08 : 0.25)
    this.level('birds', 0.2 * smoothstep(35, 100, surf.z) * (under ? 0 : 1), 0.8)
    // Each wave is heard once as it breaks over the place where he is.
    if (w && w.id !== this.broke && w.face < 1.5 && w.ahead < 10 && w.ahead > -6) {
      this.broke = w.id
      this.play('crash', clamp(0.35 + 0.22 * w.size, 0.4, 1), 0.95 - 0.06 * w.size, side)
    }
    // The world goes quiet as the wave lifts you, then opens up as you stand.
    this.filter.frequency.setTargetAtTime(under ? 320 : lifted ? 420 : surf.inBarrel ? 1500 : 16000, t, under ? 0.05 : lifted ? 0.08 : 0.15)
    // The band comes in from the top as he stands, and plays up as the wave gets better.
    if (riding && !this.rode) this.loops.riding?.start(0)
    this.rode = riding
    this.level('riding', riding ? 0.34 + 0.03 * score : 0, riding ? 0.12 : 0.7)
    this.level('waiting', riding || under ? 0 : lifted ? 0.09 : 0.26, riding ? 0.2 : 1.6)
  }
}
