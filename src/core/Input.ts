export type Held = 'left' | 'right' | 'forward' | 'back'
export type Press = 'pop' | 'spin' | 'shaka' | 'camera' | 'lineup' | 'mute' | 'stats'

const HELD: Record<string, Held> = {
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', KeyW: 'forward', ArrowUp: 'forward', KeyS: 'back', ArrowDown: 'back',
}
const PRESS: Record<string, Press> = {
  Space: 'pop', KeyS: 'spin', ArrowDown: 'spin', KeyE: 'shaka', KeyC: 'camera', KeyR: 'lineup', KeyM: 'mute', Backquote: 'stats',
}

/** Keyboard, mouse and touch, turned into what the player means. */
export class Input {
  private held = new Set<Held>()
  private listeners = new Set<(p: Press) => void>()
  private stop = new AbortController()
  private lookX = 0
  private lookY = 0
  private zoomBy = 0
  private finger: { id: number; x: number; y: number } | undefined

  constructor() {
    const on = { signal: this.stop.signal }
    addEventListener('keydown', (e) => {
      const hold = HELD[e.code]
      const press = PRESS[e.code]
      if (!hold && !press) return
      if (e.target instanceof HTMLButtonElement && e.code === 'Space') e.target.blur()
      e.preventDefault()
      if (e.repeat) return
      if (hold) this.held.add(hold)
      if (press) this.press(press)
    }, on)
    addEventListener('keyup', (e) => HELD[e.code] && this.held.delete(HELD[e.code]), on)
    addEventListener('blur', () => this.held.clear(), on)
  }

  /** Mouse and finger look, on the picture itself. Click to capture the mouse, Escape to let go. */
  watch(el: HTMLElement) {
    const on = { signal: this.stop.signal }
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        // Browsers may refuse, for instance straight after Escape. Dragging still works.
        void Promise.resolve(el.requestPointerLock?.()).catch(() => {})
      }
      this.finger = { id: e.pointerId, x: e.clientX, y: e.clientY }
    }, on)
    addEventListener('pointermove', (e) => {
      if (document.pointerLockElement === el) {
        this.lookX += e.movementX
        this.lookY += e.movementY
      } else if (this.finger?.id === e.pointerId) {
        this.lookX += e.clientX - this.finger.x
        this.lookY += e.clientY - this.finger.y
        this.finger.x = e.clientX
        this.finger.y = e.clientY
      }
    }, on)
    for (const type of ['pointerup', 'pointercancel'] as const) addEventListener(type, () => (this.finger = undefined), on)
    el.addEventListener('wheel', (e) => (this.zoomBy += e.deltaY), { passive: true, ...on })
    el.addEventListener('contextmenu', (e) => e.preventDefault(), on)
  }

  is(h: Held) {
    return this.held.has(h)
  }
  hold(h: Held, down: boolean) {
    if (down) this.held.add(h)
    else this.held.delete(h)
  }
  press(p: Press) {
    for (const l of this.listeners) l(p)
  }
  onPress(l: (p: Press) => void) {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }
  /** Mouse travel since last asked, in pixels. */
  takeLook() {
    const look = { x: this.lookX, y: this.lookY, zoom: this.zoomBy }
    this.lookX = this.lookY = this.zoomBy = 0
    return look
  }
  dispose() {
    this.stop.abort()
  }
}
