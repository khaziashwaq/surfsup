import { Component, Suspense, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { PCFShadowMap } from 'three'
import { Canvas } from '@react-three/fiber'
import { useProgress as useLoading } from '@react-three/drei'
import type { Held, Press } from '../core/Input'
import { quality, touch } from '../core/device'
import { useGame, useProgress } from '../core/store'
import { DARES, rankFor } from '../game/dares'
import { Meter, Scene } from '../game/Scene'
import { Session } from '../game/Session'

declare const __COMMIT__: string

export function App() {
  const [session] = useState(() => new Session())
  const [loaded, setLoaded] = useState(false)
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
            <Mounted then={() => setLoaded(true)} />
          </Suspense>
        </Catch>
      </Canvas>
      {phase === 'title' ? <Title loaded={loaded} failed={failed} start={() => session.start()} /> : <Hud />}
      {phase === 'playing' && touch && <TouchControls session={session} />}
      <Fade />
      <Stats text={stats} />
      <div id="build">surfs up {__COMMIT__}</div>
    </>
  )
}

function Mounted({ then }: { then: () => void }) {
  useEffect(then, []) // eslint-disable-line
  return null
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
  ['W', 'hold to paddle'],
  ['A D', 'steer'],
  ['S', 'turn to face the other way'],
  ['Space', 'pop up, or dive under white water'],
  ['Mouse', 'look around'],
]

function Title({ loaded, failed, start }: { loaded: boolean; failed: boolean; start: () => void }) {
  const percent = useLoading((s) => s.progress)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (loaded) button.current?.focus({ preventScroll: true })
  }, [loaded])
  return (
    <main id="intro">
      <h1>Surfs Up</h1>
      <p>Paddle out and wait for a wave. Turn for the beach, paddle as it reaches you, and pop up when it lifts you. Then ride along it, just ahead of the foam.</p>
      <dl className="keys">
        {KEYS.map(([k, what]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <button id="start" ref={button} disabled={!loaded} onClick={start}>
        {failed ? 'Could not load. Refresh to try again' : loaded ? 'Paddle out' : `Getting the board… ${Math.round(percent)}%`}
      </button>
    </main>
  )
}

function Hud() {
  const { hint, urgent, arms, speed, distance, result, toast, score, move, kai } = useGame((s) => s.hud)
  const muted = useGame((s) => s.muted)
  const { best, heat, dares } = useProgress()
  const next = DARES.find((d) => !dares.includes(d.id))
  return (
    <div id="hud">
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
          <div>{speed} km/h · {distance} m</div>
        </div>
      )}
      {move && <div id="move" key={move}>{move}</div>}
      {kai && <div id="kai"><b>Kai</b> {kai}</div>}
      <div id="dare">
        <div className="rank">{rankFor(dares.length)} <span>{dares.length} of {DARES.length}</span></div>
        <div>{next ? next.text : 'Every dare done'}</div>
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
          <div>{result.stats}</div>
          {result.dare && <div className="note">Dare done: {result.dare}</div>}
          {result.note && <div className="note">{result.note}</div>}
        </div>
      )}
      {!touch && <div id="help">C camera · E shaka · R back to the line-up · M sound</div>}
    </div>
  )
}

function TouchControls({ session }: { session: Session }) {
  const { input } = session
  const button = (label: string, name: string, act: { hold?: Held; press?: Press }) => {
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
        {button('◀', 'Steer left', { hold: 'left' })}
        {button('▶', 'Steer right', { hold: 'right' })}
      </div>
      <div>
        {button('🤙', 'Throw a shaka', { press: 'shaka' })}
        {button('Turn', 'Turn to face the other way, or slow down', { hold: 'back', press: 'spin' })}
      </div>
      <div>
        {button('Paddle', 'Paddle', { hold: 'forward' })}
        {button('Pop up', 'Pop up, or dive under white water', { press: 'pop' })}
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
  return <pre id="stats" ref={text} hidden={!on} />
}
