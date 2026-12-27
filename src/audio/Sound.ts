import { clamp, smoothstep } from '../core/math'
import type { SurfPhysics } from '../surf/SurfPhysics'

const NOTES = [220, 261.6, 329.6, 392, 440, 523.3, 659.3, 784]
const PATTERN = [0, 2, 4, 5, 3, 5, 4, 6, 1, 3, 5, 6, 4, 7, 5, 6]

/** Everything is synthesised, so there are no sound files to load. */
export class Sound {
  private ctx = new AudioContext()
  private master = this.ctx.createGain()
  private filter = this.ctx.createBiquadFilter()
  private roar = this.ctx.createGain()
  private wind = this.ctx.createGain()
  private music = this.ctx.createGain()
  private nextNote = 0
  private step = 0
  muted = false

  constructor() {
    const { ctx } = this
    this.filter.type = 'lowpass'
    this.filter.frequency.value = 6000
    this.filter.connect(this.master).connect(ctx.destination)
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const noise = (type: BiquadFilterType, freq: number, gain: GainNode) => {
      const src = ctx.createBufferSource()
      src.buffer = buffer
      src.loop = true
      const f = ctx.createBiquadFilter()
      f.type = type
      f.frequency.value = freq
      gain.gain.value = 0
      src.connect(f).connect(gain).connect(this.filter)
      src.start()
    }
    noise('lowpass', 420, this.roar)
    noise('bandpass', 1500, this.wind)
    this.music.gain.value = 0
    this.music.connect(this.filter)
  }

  resume() {
    void this.ctx.resume()
  }

  thump() {
    const { ctx } = this
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    const t = ctx.currentTime
    o.frequency.setValueAtTime(130, t)
    o.frequency.exponentialRampToValueAtTime(34, t + 0.35)
    g.gain.setValueAtTime(0.7, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.5)
    o.connect(g).connect(this.master)
    o.start(t)
    o.stop(t + 0.5)
  }

  update(surf: SurfPhysics) {
    const { ctx } = this
    const t = ctx.currentTime
    const w = surf.wave
    const near = w ? Math.exp(-Math.abs(w.ahead) / 14) : 0
    const pocket = w ? 1 - smoothstep(0, 9, w.face) : 0
    const riding = surf.mode === 'stand'
    const lifted = surf.mode === 'prone' && surf.caught
    this.master.gain.setTargetAtTime(this.muted ? 0 : 0.8, t, 0.05)
    this.roar.gain.setTargetAtTime(0.1 + near * (0.35 + 0.5 * pocket), t, 0.15)
    this.wind.gain.setTargetAtTime(riding ? clamp((surf.speed - 3) * 0.03, 0, 0.2) : 0.008, t, 0.12)
    // The world goes quiet as the wave lifts you, then opens up as you stand.
    this.filter.frequency.setTargetAtTime(lifted || surf.mode === 'wipeout' || surf.dive > 0.3 ? 260 : surf.inBarrel ? 1100 : 9000, t, lifted ? 0.08 : 0.15)
    this.music.gain.setTargetAtTime(riding ? 0.16 : 0, t, riding ? 0.1 : 0.4)

    if (!riding) {
      this.nextNote = t
      this.step = 0
    }
    while (riding && this.nextNote < t + 0.1) {
      this.note(NOTES[PATTERN[this.step % 16]], 0.22, 'triangle', 0.7)
      if (this.step % 4 === 0) this.note(this.step % 32 < 16 ? 55 : 43.65, 0.4, 'sawtooth', 0.6)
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
