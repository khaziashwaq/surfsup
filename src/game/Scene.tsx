import { useMemo, useRef, useState, useEffect, use } from 'react'
import * as THREE from 'three'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { titleShot } from '../camera/titleShot'
import { Surfer, type SurferData } from '../character/Surfer'
import { full, low, quality } from '../core/device'
import { damp, lerp, smoothstep } from '../core/math'
import { Sharpness } from '../core/pace'
import { useGame } from '../core/store'
import { SprayMaker } from '../fx/SprayMaker'
import { makeComposer } from '../fx/post'
import { Ocean, Whitewater } from '../ocean/OceanSurface'
import { setWind } from '../world/air'
import { SUN, SUN_COLOR, SUN_STRENGTH } from '../world/light'
import { makeNature, type NatureFiles } from '../world/nature'
import { makeSky } from '../world/sky'
import { landHeight, landReady } from '../world/terrain'
import { Phase } from './frame'
import type { Session } from './Session'

type With = { session: Session }
const file = (name: string) => import.meta.env.BASE_URL + name

/** Where he stands on the title screen. */
const BEACH = new THREE.Vector3(0.5, landHeight(0.5, 109.5), 109.5)

const PHOTOS = ['sky.webp', 'foam.webp', 'skin.jpg'].map(file)

const GROUND = ['sand.jpg', 'sand-wet.jpg', 'land-light.webp', 'canopy.webp', 'canopy-tone.webp', 'cliff.webp', 'ledges.webp', 'creeper.webp', 'trees.webp', 'trees-tilt.webp', 'bark.webp'].map(file)
const PROPS = ['rocks.glb', 'trunk-a.glb', 'trunk-b.glb', 'branches.glb'].map(file)

/** Loads everything first, so that nothing below is ever built twice. */
export function Scene({ session, ready }: With & { ready: Promise<void> }) {
  const [skyPhoto, foam, skin] = useLoader(THREE.TextureLoader, PHOTOS)
  const [sand, wet, light, canopy, tone, cliff, ledges, creeper, trees, tilt, bark] = useLoader(THREE.TextureLoader, GROUND)
  const [rocks, ...wood] = useGLTF(PROPS, false, false).map((g) => g.scene as THREE.Group)
  const figure = useGLTF(file('surfer.glb'), false, false)
  const data = JSON.parse(useLoader(THREE.FileLoader, file('surfer.json')) as string) as SurferData
  use(ready)
  use(landReady)
  return (
    <>
      <Clock session={session} />
      <Camera session={session} />
      <Lights session={session} />
      <Sea session={session} photo={skyPhoto} foam={foam} />
      <Land ground={{ sand, wet, light, canopy, tone, cliff, ledges, creeper }} trees={trees} tilt={tilt} bark={bark} rocks={rocks} wood={wood} />
      <SurferActor session={session} figure={figure.scene as THREE.Group} data={data} skin={skin} />
      <SprayFx session={session} />
      <Film session={session} />
    </>
  )
}

/** Holds one of our own systems for as long as the component lives, in a group React can place. */
function useSystem<T>(build: (group: THREE.Group) => T) {
  return useState(() => {
    const group = new THREE.Group()
    return { group, system: build(group) }
  })[0]
}

function Clock({ session }: With) {
  useFrame(({ gl }, delta) => {
    gl.info.reset()
    session.advance(delta)
    setWind(session.time)
  }, Phase.simulate)
  return null
}

function Camera({ session }: With) {
  const canvas = useThree((s) => s.gl.domElement)
  useEffect(() => session.input.watch(canvas), [session, canvas])
  useFrame(({ camera }) => {
    const mouse = session.input.takeLook()
    const lens = camera as THREE.PerspectiveCamera
    if (session.playing) session.follow.update(lens, session.real, session.time, session.surf, mouse)
    else titleShot(lens, session.time, BEACH)
  }, Phase.camera)
  return null
}

function Lights({ session }: With) {
  const sun = useRef<THREE.DirectionalLight>(null!)
  const bounce = useRef<THREE.DirectionalLight>(null!)
  const target = useMemo(() => new THREE.Object3D(), [])
  useFrame(() => {
    const { surf, playing } = session
    // The shadow map covers only a few metres, so it follows whoever is in the picture.
    if (playing) target.position.set(surf.x, surf.y + 0.6, surf.z)
    else target.position.copy(BEACH).setY(BEACH.y + 0.9)
    sun.current.position.copy(target.position).addScaledVector(SUN, 25)
    bounce.current.intensity = 2.8
  }, Phase.light)
  return (
    <>
      <primitive object={target} />
      <directionalLight
        ref={sun} target={target} color={SUN_COLOR} intensity={SUN_STRENGTH} castShadow
        shadow-mapSize={[2048, 2048]} shadow-normalBias={0.012} shadow-radius={2.5}
      >
        <orthographicCamera attach="shadow-camera" args={[-4, 4, 4, -4, 1, 60]} />
      </directionalLight>
      {/* Light thrown back off the bright sand and sea, like a photographer's reflector. */}
      <directionalLight ref={bounce} color="#fff2e2" position={[-0.45, 0.35, 1]} />
      {/* And up from below, under chins and arms. */}
      <hemisphereLight args={['#000', '#d8c39c', 1.5]} />
    </>
  )
}

function Sea({ session, photo, foam }: With & { photo: THREE.Texture; foam: THREE.Texture }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const { group, system: ocean } = useSystem((g) => {
    const sky = makeSky(gl, scene, photo, quality.sky)
    const ocean = new Ocean(g, session.sea, sky, foam, quality.ocean)
    new Whitewater(g, ocean.waves, quality.puffs)
    return ocean
  })
  const focus = useRef(0)
  useFrame(() => {
    const { surf, playing, real } = session
    const { wave: w, mode } = surf
    // The finest part of the grid sits on the wave when it is close, otherwise under the surfer.
    const at = !playing ? 97 : w && Math.abs(w.ahead) < 14 ? surf.z - w.ahead + 1.2 : surf.z
    focus.current = Math.abs(at - focus.current) > 30 ? at : lerp(focus.current, at, damp(5, real))
    const centre = playing ? surf : { x: BEACH.x, z: 92 }
    ocean.update(gl, session.dt, session.time, { x: centre.x, z: focus.current }, {
      x: centre.x, z: centre.z, heading: surf.heading,
      visible: playing && mode !== 'wipeout' ? 1 - surf.dive : 0,
      trail: playing && mode === 'stand' ? 0.7 + 0.3 * Math.abs(surf.turn) : 0,
      splash: playing && mode === 'wipeout' ? Math.max(0, 0.9 - surf.modeTime) : 0,
    })
  }, Phase.ocean)
  return <primitive object={group} />
}

function Land(files: NatureFiles) {
  const gl = useThree((s) => s.gl)
  const { group } = useSystem((g) => makeNature(gl, g, files, quality))
  return <primitive object={group} />
}

function SurferActor({ session, figure, data, skin }: With & { figure: THREE.Group; data: SurferData; skin: THREE.Texture }) {
  const { group, system: surfer } = useSystem((g) => new Surfer(g, figure, data, skin, quality.locks))
  const eye = useMemo(() => new THREE.Vector3(), [])
  useEffect(() => {
    const quiet = session.input.onPress((p) => p === 'shaka' && surfer.throwShaka(session.time))
    const deaf = session.on((e) => e.type === 'rideEnd' && surfer.throwShaka(session.time + 0.35, 4))
    return () => (quiet(), deaf())
  }, [session, surfer])
  useFrame(({ camera, scene }) => {
    surfer.environment = scene.environment
    eye.copy(camera.position)
    if (session.playing) surfer.update(session.dt, session.surf, session.tumble, session.time, eye)
    else surfer.stand(session.real, session.time, BEACH, Math.PI + 0.12, eye)
  }, Phase.character)
  return <primitive object={group} />
}

function SprayFx({ session }: With) {
  const { group, system: spray } = useSystem((g) => new SprayMaker(g))
  useEffect(() => session.on((e) => spray.event(e, session.surf)), [session, spray])
  useFrame(() => {
    if (session.playing) spray.update(session.dt, session.surf, session.tumble)
  }, Phase.effects)
  return <primitive object={group} />
}

/** Draws the finished picture, and lowers its resolution when the machine cannot keep up. */
function Film({ session }: With) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const setDpr = useThree((s) => s.setDpr)
  const [{ composer, grade }] = useState(() => {
    gl.info.autoReset = false // one frame is many passes; Clock starts the count
    Object.assign(globalThis, { stage: { gl, scene, camera } }) // for the console, like `game`
    return makeComposer(gl, scene, camera, quality.samples)
  })
  useEffect(() => {
    composer.setPixelRatio(dpr)
    composer.setSize(size.width, size.height)
  }, [composer, dpr, size])
  const sharp = useState(() => new Sharpness())[0]
  const best = Math.min(quality.dpr, Math.sqrt(quality.pixels / (size.width * size.height)))
  useEffect(() => setDpr(best * sharp.scale), [best, setDpr, sharp])
  useFrame((_, delta) => {
    if (!low && !full && !document.hidden && sharp.frame(delta)) setDpr(best * sharp.scale)
    const { surf, playing } = session
    const t = surf.modeTime
    grade.uniforms.uDunk.value = playing && surf.mode === 'wipeout' ? smoothstep(0.25, 0.5, t) * (1 - smoothstep(1.0, 1.7, t)) : 0
    grade.uniforms.uTime.value = session.time % 100
    composer.render()
  }, Phase.draw)
  return null
}

/** Numbers for the corner overlay, a few times a second. */
export function Meter({ show }: { show: (text: string) => void }) {
  const seen = useRef({ frames: 0, since: 0, worst: 0 })
  const on = useGame((s) => s.stats)
  useFrame(({ gl, clock, viewport }, delta) => {
    const s = seen.current
    s.frames++
    s.worst = Math.max(s.worst, delta)
    const now = clock.elapsedTime
    if (!on || now - s.since < 0.5) return
    const { render, memory } = gl.info
    const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory
    show(
      [
        `${Math.round(s.frames / (now - s.since))} fps · worst frame ${(s.worst * 1000).toFixed(0)} ms`,
        `${render.calls} draw calls · ${(render.triangles / 1000).toFixed(0)}k triangles`,
        `${memory.geometries} geometries · ${memory.textures} textures${heap ? ` · ${(heap.usedJSHeapSize / 1e6).toFixed(0)} MB script memory` : ''}`,
        `resolution x${viewport.dpr.toFixed(2)}`,
      ].join('\n'),
    )
    seen.current = { frames: 0, since: now, worst: 0 }
  }, Phase.measure)
  return null
}
