import { clamp, smoothstep } from '../core/math'
import type { SurfPhysics } from '../surf/SurfPhysics'

const NOTES = [220, 261.6, 329.6, 392, 440, 523.3, 659.3, 784]
const PATTERN = [0, 2, 4, 5, 3, 5, 4, 6, 1, 3, 5, 6, 4, 7, 5, 6]

const fetched = new Map<string, Promise<ArrayBuffer>>()
/** Starts the downloads early; nothing waits for them. */
export function loadSounds(url: (name: string) => string) {
  for (const n of ['surf', 'rush', 'wind', 'birds', 'crash', 'slap']) {
    const file = fetch(url(`${n}.m4a`)).then((r) => r.arrayBuffer())
    file.catch(() => {}) // no sound is better than no game
    fetched.set(n, file)
  }
}

/** The sea and everything in it are recordings of the real thing. Only the music is played by the computer. */
export class Sound {
  private ctx = new AudioContext()
  private master = this.ctx.createGain()
  private filter = this.ctx.createBiquadFilter()
  private music = this.ctx.createGain()
  private loops: Record<string, GainNode> = {}
  private takes: Record<string, { buffer: AudioBuffer; length: number; last: number }> = {}
  private broke = -1 // the last wave heard breaking
  private nextNote = 0
  private step = 0
  muted = false

  constructor() {
    const { ctx } = this
    const limit = ctx.createDynamicsCompressor() // only catches the loudest crashes
    limit.threshold.value = -6
    limit.ratio.value = 12
    this.filter.type = 'lowpass'
    this.filter.frequency.value = 6000
    this.filter.connect(limit).connect(this.master).connect(ctx.destination)
    this.music.gain.value = 0
    this.music.connect(this.filter)
    const parts = [
      this.loop('sea', 'surf', 1),
      this.loop('roar', 'surf', 0.72, 23), // the same sea, slower and deeper: white water close by
      this.loop('rush', 'rush', 1.35),
      this.loop('wind', 'wind', 1),
      this.loop('birds', 'birds', 1),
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
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.loop = true
    src.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = 0
    src.connect(gain).connect(this.filter)
    src.start(0, from)
    this.loops[name] = gain
  }

  /** One of several takes, never the same twice running, and never quite the same pitch. */
  private play(name: string, volume: number, rate = 1) {
    const t = this.takes[name]
    if (!t) return
    const count = Math.round(t.buffer.duration / t.length)
    t.last = (t.last + 1 + Math.floor(Math.random() * (count - 1))) % count
    const src = this.ctx.createBufferSource()
    const gain = this.ctx.createGain()
    src.buffer = t.buffer
    src.playbackRate.value = rate * (0.96 + Math.random() * 0.08)
    gain.gain.value = volume * (0.85 + Math.random() * 0.3)
    src.connect(gain).connect(this.filter)
    src.start(0, t.last * t.length + 0.03, t.length - 0.06)
  }

  private level(name: string, to: number, time: number) {
    this.loops[name]?.gain.setTargetAtTime(to, this.ctx.currentTime, time)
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

  update(surf: SurfPhysics) {
    const { ctx } = this
    const t = ctx.currentTime
    const w = surf.wave
    const near = w ? Math.exp(-Math.abs(w.ahead) / 14) : 0
    const pocket = w ? 1 - smoothstep(0, 9, w.face) : 0
    const riding = surf.mode === 'stand'
    const lifted = surf.mode === 'prone' && surf.caught
    const under = surf.under > 0.4
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.9, t, 0.05)
    this.level('sea', 0.75, 0.3)
    this.level('roar', near * (0.8 + 0.85 * pocket) * (under ? 1.6 : 1), 0.15)
    this.level('rush', under ? 0.25 : clamp((surf.speed - 1.2) * 0.06, 0, 0.5) * (1 + 0.7 * Math.abs(surf.turn)), 0.1)
    this.level('wind', riding ? clamp((surf.speed - 3) * 0.09, 0, 0.55) : 0.10, 0.25)
    this.level('birds', 0.2 * smoothstep(35, 100, surf.z) * (under ? 0 : 1), 0.8)
    // Each wave is heard once as it breaks over the place where he is.
    if (w && w.id !== this.broke && w.face < 1.5 && w.ahead < 10 && w.ahead > -6) {
      this.broke = w.id
      this.crash(clamp(0.35 + 0.22 * w.size, 0.4, 1))
    }
    // The world goes quiet as the wave lifts you, then opens up as you stand.
    this.filter.frequency.setTargetAtTime(under ? 320 : lifted ? 420 : surf.inBarrel ? 1500 : 16000, t, under ? 0.05 : lifted ? 0.08 : 0.15)
    this.music.gain.setTargetAtTime(riding ? 0.07 : 0, t, riding ? 0.4 : 0.4)

    if (!riding) {
      this.nextNote = t
      this.step = 0
    }
    while (riding && this.nextNote < t + 0.1) {
      this.note(NOTES[PATTERN[this.step % 16]], 0.22, 'triangle', 0.7)
      if (this.step % 4 === 0) this.note(this.step % 32 < 16 ? 55 : 43.65, 0.4, 'triangle', 0.8)
      this.step++
      this.nextNote += 0.125
    }
  }

  private note(freq: number, len: number, type: OscillatorType, vol: number) {
    const o = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    o.type = type
    o.frequency.value = freq
    g.gain.setValueAtTime(vol, this.nextNote)
    g.gain.exponentialRampToValueAtTime(0.001, this.nextNote + len)
    o.connect(g).connect(this.music)
    o.start(this.nextNote)
    o.stop(this.nextNote + len)
  }
}
