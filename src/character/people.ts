import { flags } from '../core/device'
import people from './people.json'

/** How one surfer looks. tools/build-surfer.py shapes the body and paints the skin from the same entry. */
export type Person = {
  name: string
  hair: {
    /** Metres on the crown, and at the sides and nape. */
    top: number
    side: number
    /** 0 straight, 1 salt-water waves, 2 curls. */
    curl: number
    /** 1 for tight coils that stand off the head. */
    coil: number
    /** How far it stands up at the root. */
    lift: number
    /** How firmly it is pushed back off the face. */
    back: number
    root: number[]
    tip: number[]
    sun: number[]
  }
  eyes: number[]
  shorts: { hem: number; style: string; colours: string[] }
  suit?: { colours: string[] }
}

/** ?surfer=1 to ?surfer=10 try the others on. */
const pick = Number(flags.get('surfer') ?? 1)
export const WHO = people[pick - 1] ? pick : 1
export const PERSON = people[WHO - 1] as unknown as Person
