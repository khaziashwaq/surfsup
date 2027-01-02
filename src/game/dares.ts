import type { Card } from '../surf/Judge.ts'

/** What has just happened, for a dare to look at. */
export type News = { did?: 'stand' | 'dive'; card?: Card; distance?: number; made?: boolean; fell?: boolean; heat?: number }

type Dare = { id: string; text: string; done: (n: News) => boolean }

/** Shown one at a time, each a little further than the last, but any of them counts whenever it is done. The first few teach; the last few take practice. */
export const DARES: Dare[] = [
  { id: 'stand', text: 'Stand up on a wave', done: (n) => n.did === 'stand' },
  { id: 'far', text: 'Ride for 40 metres', done: (n) => (n.distance ?? 0) >= 40 },
  { id: 'turn', text: 'Turn up the face, then back down it', done: (n) => (n.card?.turns ?? 0) >= 2 },
  { id: 'made', text: 'Finish a wave on your feet', done: (n) => !!n.card && !n.fell && (n.distance ?? 0) > 25 },
  { id: 'four', text: 'Score a 4', done: (n) => (n.card?.score ?? 0) >= 4 },
  { id: 'dive', text: 'Dive under a broken wave', done: (n) => n.did === 'dive' },
  { id: 'cutback', text: 'Do a cutback: turn right round to the white water', done: (n) => !!n.card?.moves.some((m) => m.trick === 'cutback') },
  { id: 'barrel', text: 'Slow down and let the wave cover you: get barrelled', done: (n) => (n.card?.barrel ?? 0) > 0.8 },
  { id: 'air', text: 'Jump off the top of a wave, and land it', done: (n) => (n.card?.air ?? 0) > 0.35 },
  { id: 'seven', text: 'Score a 7', done: (n) => (n.card?.score ?? 0) >= 7 },
  { id: 'deep', text: 'Stay in the barrel for 3 seconds, and come out', done: (n) => (n.card?.barrel ?? 0) >= 3 },
  { id: 'heat', text: 'Two waves that add up to 15', done: (n) => (n.heat ?? 0) >= 15 },
  { id: 'nine', text: 'Score a 9', done: (n) => (n.card?.score ?? 0) >= 9 },
]

const RANKS: [number, string][] = [[13, 'Legend'], [9, 'Charger'], [6, 'Local'], [3, 'Grom'], [0, 'First timer']]
export const rankFor = (done: number) => RANKS.find(([from]) => done >= from)![1]

/** A heat is the best two waves, as in a contest. */
export const heatOf = (scores: number[]) => [...scores].sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0)
