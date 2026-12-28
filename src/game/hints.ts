import { touch } from '../core/device'
import type { SurfPhysics } from '../surf/SurfPhysics'

const key = touch
  ? { paddle: 'PADDLE', pop: 'POP UP', dive: 'POP UP', turn: 'TURN', left: '◀', right: '▶' }
  : { paddle: 'W', pop: 'SPACE', dive: 'SPACE', turn: 'S', left: 'A', right: 'D' }

const press = touch ? 'Tap' : 'Press'

/** Nearer the beach than this, waves have broken before they get to him. */
export const TOO_FAR_IN = 11

/** What someone sitting on the next board would shout. Goes quieter once he has caught a few. */
export function hintFor(surf: SurfPhysics, rides: number): { hint: string; urgent: boolean } {
  const { mode, wave: w, facing } = surf
  const say = (hint: string, urgent = false) => ({ hint, urgent })
  const learning = rides < 4

  if (mode === 'stand') {
    if (surf.inBarrel) return say('BARREL!', true)
    if (surf.ride.time < 2.5 && learning) return say(`Turn along the wave: ${(w?.side ?? 1) > 0 ? key.left : key.right}`)
    return say('')
  }
  if (mode === 'done' || mode === 'wipeout' || mode === 'climb') return say('')
  if (surf.caught) return say(`${key.pop}!`, true)

  if (mode === 'wade') return say(facing < -0.2 ? `Hold ${key.paddle} to wade back out` : `${press} ${key.turn} to face the sea`)

  if (surf.dive) return say('')

  const gap = w ? w.ahead : 99
  const broken = !!w && w.face < -1.5
  if (facing < -0.2) {
    if (broken && gap > 0 && gap < 16) return say(gap < 4 ? `${key.dive}!` : `White water. ${press} ${key.dive} to dive under it`, gap < 4)
    if (surf.z > TOO_FAR_IN) return say(`Hold ${key.paddle} to paddle back out`)
    if (w && !broken && gap > 10 && gap < 60) return say(`A wave! ${press} ${key.turn} to face the beach`)
    return say(learning ? 'Watch the horizon for a wave' : '')
  }
  if (surf.z > TOO_FAR_IN && !(mode === 'prone' && gap < 16 && !broken)) return say(`${press} ${key.turn} to turn round, then paddle back out`)
  if (mode === 'prone') return say(surf.arms <= 0.02 ? 'Your arms are tired…' : gap < 16 && learning ? 'Keep paddling. Feel it lift you' : '')
  if (gap < 24 && gap > 7) return say(`Now! Hold ${key.paddle}`, learning)
  if (gap < 60) return say(learning ? `Here it comes. Hold ${key.paddle} just before it reaches you` : '')
  return say(learning ? 'Wait for the next one' : '')
}
