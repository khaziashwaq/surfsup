import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Phase = 'title' | 'playing'
export type Result = { title: string; stats: string; note: string }

/** What the interface shows. The game writes to it a few times a second; React draws it. Nothing in the game reads it back. */
export type Hud = {
  hint: string
  urgent: boolean
  arms: number | undefined // undefined hides the meter
  speed: number | undefined // km/h
  distance: number
  result: Result | undefined
  toast: string
}

type State = {
  phase: Phase
  hud: Hud
  fade: number // goes up each time the picture should fade in from dark
  muted: boolean
  stats: boolean
}

export const emptyHud: Hud = { hint: '', urgent: false, arms: undefined, speed: undefined, distance: 0, result: undefined, toast: '' }

export const useGame = create<State>(() => ({ phase: 'title', hud: emptyHud, fade: 0, muted: false, stats: false }))

export const setHud = (next: Hud) => {
  const now = useGame.getState().hud
  const same = (Object.keys(next) as (keyof Hud)[]).every((k) => now[k] === next[k])
  if (!same) useGame.setState({ hud: next })
}

/** Kept between visits. */
type Progress = { best: number; rides: number; keepRide: (distance: number) => boolean }

export const useProgress = create<Progress>()(
  persist(
    (set, get) => ({
      best: Number(globalThis.localStorage?.getItem('surfsup-best') ?? 0), // from before progress had a store
      rides: 0,
      /** True when it was his longest yet. */
      keepRide(distance) {
        const record = distance > get().best
        set({ rides: get().rides + 1, best: Math.max(distance, get().best) })
        return record
      },
    }),
    { name: 'surfsup-progress' },
  ),
)
