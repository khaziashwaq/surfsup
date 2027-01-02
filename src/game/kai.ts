import type { Card, Move } from '../surf/Judge.ts'

/**
 * Kai sits in the channel and shouts. Everything Kai can say is here; tools/build-voice.py reads this file and records
 * it, so after changing a line run that. A line with no recording is still shown.
 */
export const LINES = {
  welcome: ["Hey, you made it! I'm Kai. I'll be in the channel, yelling at you.", 'Look at that water. Come on, first wave is yours.'],
  back: ["Welcome back! It's still pumping.", 'Hey, there you are. Ready for another one?'],
  wait: ["Watch the horizon. When it goes dark, that's a wave.", 'No rush. The good ones are worth the wait.', 'Breathe. Just feel it lift you.', 'Best office in the world, this.', "Something's coming. I can feel it."],
  turnround: ["That one's yours! Turn around!", 'Outside! Turn and face the beach!'],
  paddle: ['Now! Paddle, paddle, paddle!', 'Go, go, go! Dig deep!', 'This one! Paddle!'],
  up: ['Get up! Get up!', 'Stand up!', 'Now! On your feet!'],
  first: ["You're up! You're surfing!"],
  stand: ['Yes! Ride along the wave!', "You're on! Get moving!", "That's it, look where you want to go!"],
  tube: ["You're inside it! Stay there!", 'Get in there!', 'Oh, you are so deep!'],
  out: ['Out the other side! Are you kidding me?', 'You came out! You came out!', 'Right out the end! Yes!'],
  turn: ['Oh, nice turn!', 'Big spray!', 'Do that again!', 'So smooth!'],
  cutback: ['Beautiful cutback!', 'Right back to the white water. Lovely.'],
  nose: ["Don't go straight down. Turn along the wave.", 'Nose went in. Lean back, and angle it.', "Ouch. That's one way to check the bottom."],
  foam: ['It caught you. Stay ahead of the white stuff.', 'Washing machine! You okay?', 'Hold your breath, it lets go in a second.'],
  balance: ['Too soon. Wait till it really has you.', "Almost. Let the wave lift you first, then stand."],
  late: ['Missed it. Start paddling a bit sooner.', 'It went under you. Next one.'],
  poor: ["That's a start. Stay closer to the steep bit.", 'Okay. Now try turning on the next one.', "Good, you stayed up. Now have some fun with it."],
  good: ['Nice one! That had real style.', "Now we're talking!", "I'd have been happy with that."],
  great: ['Whoa! That was a proper wave!', 'The whole beach saw that!', 'Who even are you right now?'],
  epic: ['Are you serious? That was unreal!', 'Best wave of the day. Best wave of the year!'],
  dare: ["That's the one I dared you to do!", 'Done! All right, try this next.', "Ticked it off! I've got a harder one."],
  rank: ["Okay, you're not a beginner any more.", "People are starting to know your name out here."],
  legend: ["That's everything I've got. You're a legend out here."],
  tired: ["Rest your arms a second. They'll come back."],
  shore: ['Too far in! Come back out!', 'Nice sand castle spot. The waves are out here, though.'],
  run: ["Grab your board and run! It's all happening out there!", 'Come on, last one in buys breakfast!'],
  shark: ['Shark! Sit still. Do not splash.', "There's a fin behind you! Stay calm!", "Something's circling. Hands out of the water!"],
  charge: ["It's coming! Push it away!", 'Hands on its nose! Now!'],
  shoved: ['You just punched a shark! Are you crazy?', "It's leaving! You've got guts!", 'Ha! It did not like that!'],
  bored: ["It's gone. You can breathe now.", 'Good. It got bored of you.'],
  bitten: ['It knocked you clean off! Get back on, quick!', 'That was the shark! Are you all in one piece?'],
  close: ['Oh, that was close!', 'You went right past it! I saw teeth!', 'I could not look!'],
  ahead: ['Fin ahead! Go round it!', 'Shark on the wave! Steer!'],
  bomb: ["That's the big one! Look at it!", 'Oh, this one is a monster. Go!'],
  level: ["That's it! You're ready for the next level!", 'Level up! It only gets better from here!', 'Too easy for you! Let\'s make it harder.'],
  streak: ["That's three in a row! Don't stop now!", "You're on fire! Keep it going!"],
  lost: ["That was your last board. Deep breath, we go again.", "So close! Come on, one more try."],
  dive: ['Good dive! Right under it.', "That's how you get out the back."],
} satisfies Record<string, string[]>

export type Cue = keyof typeof LINES

export const TRICKS: Record<Move['trick'], string> = { bottom: 'Bottom turn', top: 'Top turn', cutback: 'Cutback', barrel: 'Barrel', air: 'Air' }

export const cueForScore = ({ score }: Card): Cue => (score >= 9 ? 'epic' : score >= 6.5 ? 'great' : score >= 3.5 ? 'good' : 'poor')

/** Shouted over anything else that is being said. */
const URGENT = new Set<Cue>(['paddle', 'up', 'tube', 'turnround', 'out', 'first', 'charge', 'shark', 'ahead', 'shoved', 'close'])

/** Decides whether Kai says something, and which line. Never the same one twice running, and never two at once. */
export class Kai {
  private last = new Map<Cue, number>()
  private busy = 0
  private saying: Cue | undefined

  /** Returns the line to say, or nothing. `rest` is how long to leave before this cue is used again. */
  say(cue: Cue, now: number, rest = 0, length: (line: string) => number = () => 2): string | undefined {
    const before = this.last.get(cue)
    if (before !== undefined && now < this.said.get(cue)! + rest) return
    if (now < this.busy && !(URGENT.has(cue) && this.saying !== cue)) return
    const lines = LINES[cue]
    const i = before === undefined ? Math.floor(Math.random() * lines.length) : (before + 1 + Math.floor(Math.random() * Math.max(1, lines.length - 1))) % lines.length
    this.last.set(cue, i)
    this.said.set(cue, now)
    this.saying = cue
    this.busy = now + length(lines[i]) + 0.4
    return lines[i]
  }
  private said = new Map<Cue, number>()

  /** Seconds of quiet so far. */
  quiet(now: number) {
    return now - this.busy
  }
}
