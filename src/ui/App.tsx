import { Component, Suspense, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { PCFShadowMap } from 'three'
import { Canvas } from '@react-three/fiber'
import { useProgress as useLoading } from '@react-three/drei'
import type { Held, Press } from '../core/Input'
import { quality, touch } from '../core/device'
import { useGame, useProgress } from '../core/store'
import { DARES, rankFor } from '../game/dares'
import { levelAt } from '../game/levels'
import { Meter, Scene } from '../game/Scene'
import { Session } from '../game/Session'

declare const __COMMIT__: string

export function App() {
  const [session] = useState(() => new Session())
  const loaded = useGame((s) => s.ready)
  const [failed, setFailed] = useState(false)
  const phase = useGame((s) => s.phase)
  const stats = useRef<HTMLPreElement>(null)
  return (
    <>
      <Canvas
        className="view" dpr={Math.min(quality.dpr, 1)} shadows={{ type: PCFShadowMap }}
        gl={{ antialias: false, powerPreference: 'high-performance' }} camera={{ fov: 50, near: 0.12, far: 4000 }}
      >
        <Catch onError={() => setFailed(true)}>
          <Suspense fallback={null}>
            <Scene session={session} />
            <Meter show={(text) => stats.current && (stats.current.textContent = text)} />
          </Suspense>
        </Catch>
      </Canvas>
      <div id="cover" className={loaded ? 'gone' : ''} />
      {phase === 'title' ? <Title loaded={loaded} failed={failed} start={() => session.start()} restart={() => session.restart()} /> : <Hud go={() => session.input.press('next')} />}
      {phase === 'playing' && touch && <TouchControls session={session} />}
      <Fade />
      <Stats text={stats} />
    </>
  )
}

class Catch extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    console.error(error)
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const KEYS = [
  ['W', 'hold to run, then to paddle'],
  ['A D', 'steer'],
  ['S', 'turn to face the other way'],
  ['Space', 'pop up, jump off the top of a wave, dive under white water'],
  ['Enter', 'straight to the next wave'],
  ['Mouse', 'look around'],
]

const HELP = [['C', 'camera'], ['E', 'shaka'], ['B', 'beach'], ['M', 'sound']]

function Title({ loaded, failed, start, restart }: { loaded: boolean; failed: boolean; start: () => void; restart: () => void }) {
  const level = useProgress((s) => s.level)
  // Each batch of files starts its own count, so it can go back; what is shown never does.
  const progress = useLoading((s) => s.progress)
  const most = useRef(0)
  const percent = (most.current = Math.max(most.current, progress * 0.94))
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (loaded) button.current?.focus({ preventScroll: true })
  }, [loaded])
  return (
    <main id="intro" className={loaded ? 'ready' : ''}>
      <h1>Surfs Up</h1>
      <p>Run down the beach, paddle out and catch a wave. Every ride earns points. Each level has bigger waves, and before long you will not be alone out there.</p>
      <dl className="keys">
        {KEYS.map(([k, what]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <button id="start" ref={button} disabled={!loaded} onClick={start}>
        {failed ? 'Could not load. Refresh to try again' : loaded ? (level > 1 ? `Level ${level}: ${levelAt(level).name}` : 'Go surfing') : percent > 93 ? 'Almost ready' : 'Loading'}
      </button>
      {!loaded && !failed && <div id="loading" role="progressbar" aria-label="Loading" aria-valuenow={Math.round(percent)}><i style={{ transform: `scaleX(${percent / 100})` }} /></div>}
      {loaded && level > 1 && <button id="again" onClick={restart}>Start from level 1</button>}
    </main>
  )
}

function Hud({ go }: { go: () => void }) {
  const { hint, urgent, arms, speed, distance, result, toast, score, move, kai, level, name, points, need, boards, times, worth, banner, danger, next: ready } = useGame((s) => s.hud)
  const muted = useGame((s) => s.muted)
  const { best, heat, dares } = useProgress()
  const next = DARES.find((d) => !dares.includes(d.id))
  return (
    <div id="hud">
      {danger > 0 && <div id="danger" className={danger > 1 ? 'near' : ''} />}
      <div id="mark" hidden>
        <svg viewBox="0 0 34 26" width="34" height="26" aria-hidden="true"><path d="M2 24C8 20 12 9 23 2C21 9 24 18 32 24Z" /></svg>
        <span />
      </div>
      <div id="hint" role="status" className={urgent ? 'urgent' : ''}>{toast || hint}</div>
      {arms !== undefined && (
        <div id="arms">
          <span>Arms</span>
          <div><i style={{ transform: `scaleX(${arms})` }} /></div>
        </div>
      )}
      {speed !== undefined && (
        <div id="ride">
          <b>{(score ?? 0).toFixed(1)}</b>
          <div className="worth">+{worth}{times > 1 && <span>streak ×{times}</span>}</div>
          <div className="now"><span>{speed} km/h</span><span>{distance} m</span></div>
        </div>
      )}
      {move && <div id="move" key={move}>{move}</div>}
      {kai && <div id="kai"><b>Kai</b> {kai}</div>}
      <div id="dare">
        <div className="rank">Level {level} <span>{name}</span></div>
        <div className="bar" role="progressbar" aria-label="Points to the next level" aria-valuenow={points} aria-valuemax={need}><i style={{ transform: `scaleX(${Math.min(1, points / need)})` }} /></div>
        <div className="points">
          <span>{points} / {need}</span>
          {times > 1 && <span className="times">×{times}</span>}
          {boards > 0 && <span className="boards" aria-label={`${boards} boards left`}>{[1, 2, 3].map((n) => <Board key={n} left={n <= boards} />)}</span>}
        </div>
        <div className="next">{next ? `Dare: ${next.text}` : `${rankFor(dares.length)}: every dare done`}</div>
      </div>
      <div id="best">
        {heat > 0 && <div>Best two waves {heat.toFixed(1)}</div>}
        {best > 0 && <div>Longest ride {Math.round(best)} m</div>}
        {muted && <div>Sound off</div>}
      </div>
      {result && (
        <div id="result">
          <b className="score">{result.score.toFixed(1)}</b>
          <div className="title">{result.title}</div>
          <div className="worth">{result.points}</div>
          <div>{result.stats}</div>
          {result.dare && <div className="note">Dare done: {result.dare}</div>}
          {result.note && <div className="note">{result.note}</div>}
        </div>
      )}
      {banner && (
        <div id="banner" className={banner.good ? 'good' : ''} key={banner.title} role="status">
          <span>{banner.over}</span>
          <b>{banner.title}</b>
          <div>{banner.text}</div>
        </div>
      )}
      {ready && <button id="next" onClick={go}>{ready}{!touch && <kbd>Enter</kbd>}</button>}
      {!touch && <div id="help">{HELP.map(([k, what]) => <span key={k}><kbd>{k}</kbd>{what}</span>)}</div>}
    </div>
  )
}

/** One of his spare boards. */
function Board({ left }: { left: boolean }) {
  return (
    <svg viewBox="0 0 10 28" width="9" height="25" className={left ? '' : 'gone'} aria-hidden="true">
      <path d="M5 0.5C8 5 9.3 10 9.3 15.5C9.3 20 8.4 24.5 7 27.5H3C1.6 24.5 0.7 20 0.7 15.5C0.7 10 2 5 5 0.5Z" />
      <path className="stripe" d="M1 12H9M0.8 15H9.2" />
    </svg>
  )
}

/** Drawn, because phones show the arrow letters as emoji. */
function Arrow({ right }: { right?: boolean }) {
  return <svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true"><path d={right ? 'M5 2.5L17 10L5 17.5Z' : 'M15 2.5L3 10L15 17.5Z'} fill="currentColor" /></svg>
}

function TouchControls({ session }: { session: Session }) {
  const { input } = session
  const button = (label: ReactNode, name: string, act: { hold?: Held; press?: Press }) => {
    const up = () => act.hold && input.hold(act.hold, false)
    return (
      <button
        aria-label={name} onPointerUp={up} onPointerCancel={up}
        onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          if (act.hold) input.hold(act.hold, true)
          if (act.press) input.press(act.press)
        }}
      >
        {label}
      </button>
    )
  }
  return (
    <div id="touch">
      <div>
        {button(<Arrow />, 'Steer left', { hold: 'left' })}
        {button(<Arrow right />, 'Steer right', { hold: 'right' })}
      </div>
      <div>
        {button('🤙', 'Throw a shaka', { press: 'shaka' })}
        {button('Turn', 'Turn to face the other way, or slow down', { hold: 'back', press: 'spin' })}
      </div>
      <div>
        {button('Paddle', 'Paddle', { hold: 'forward' })}
        {button('Pop up', 'Pop up, jump, or dive under white water', { press: 'pop' })}
      </div>
    </div>
  )
}

/** Fades in from dark whenever the game cuts to somewhere new. */
function Fade() {
  const fade = useGame((s) => s.fade)
  return fade ? <div id="fade" key={fade} /> : null
}

function Stats({ text }: { text: React.RefObject<HTMLPreElement | null> }) {
  const on = useGame((s) => s.stats)
  return (
    <div id="stats" hidden={!on}>
      <pre ref={text} />
      <pre>version {__COMMIT__}</pre>
    </div>
  )
}
