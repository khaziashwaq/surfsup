import { useMemo, useRef, useState, useEffect, use } from 'react'
import * as THREE from 'three'
import { useFrame, useLoader, useThree } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { titleShot } from '../camera/titleShot'
import type { SkinMaps } from '../character/skin'
import { PERSON, WHO } from '../character/people'
import { Surfer, type SurferData } from '../character/Surfer'
import { full, quality } from '../core/device'
import { loadSounds } from '../audio/Sound'
import { clamp, damp, lerp } from '../core/math'
import { Sharpness, picture } from '../core/pace'
import { useGame } from '../core/store'
import { Footprints } from '../fx/Footprints'
import { SprayMaker } from '../fx/SprayMaker'
import { Film } from '../fx/Film'
import { Ocean, Whitewater } from '../ocean/OceanSurface'
import { UnderwaterPass, submerged } from '../ocean/Underwater'
import { setWind } from '../world/air'
import { LOOK } from '../world/looks'
import { SUN, SUN_COLOR, SUN_STRENGTH } from '../world/light'
import { makeNature, type NatureFiles } from '../world/nature'
import { SharkView } from '../world/shark'
import { Sky } from '../world/sky'
import { landHeight, landReady } from '../world/terrain'
import { Phase } from './frame'
import { bodyFor } from '../surf/body'
import type { Session } from './Session'

type With = { session: Session }
/** Systems that others further down need. */
type Works = { sky?: Sky; ocean?: Ocean; water?: UnderwaterPass; film?: Film }
const file = (name: string) => import.meta.env.BASE_URL + name
loadSounds(file)

/** Where he stands on the title screen. */
const BEACH = new THREE.Vector3(0.5, landHeight(0.5, 109.5), 109.5)

const HIS = `surfers/${WHO}/`
const PHOTOS = ['foam.webp', HIS + 'face.webp', 'face-relief.webp', HIS + 'skin.webp', 'pores.webp', ...(PERSON.suit ? [HIS + 'suit.webp'] : [])].map(file)

const GROUND = ['sand.jpg', 'sand-wet.jpg', 'land-light.webp', 'canopy.webp', 'canopy-tone.webp', 'cliff.webp', 'ledges.webp', 'creeper.webp', 'trees.webp', 'trees-tilt.webp', 'bark.webp'].map(file)
const PROPS = ['rocks.glb', 'trunk-a.glb', 'trunk-b.glb', 'branches.glb', 'coral.glb'].map(file)

/** The name on his board is painted once, so its lettering has to be here first. Without it he rides with plain letters. */
const lettering = Promise.all(['italic 800 54px "Archivo Wide"', '600 17px Archivo'].map((f) => document.fonts.load(f))).catch(() => [])

/** Loads everything first, so that nothing below is ever built twice. */
export function Scene({ session }: With) {
  const [foam, face, faceRelief, body, pores, suit = null] = useLoader(THREE.TextureLoader, PHOTOS)
  const [sand, wet, light, canopy, tone, cliff, ledges, creeper, trees, tilt, bark] = useLoader(THREE.TextureLoader, GROUND)
  const [rocks, trunkA, trunkB, twigs, coral] = useGLTF(PROPS, false, false).map((g) => g.scene as THREE.Group)
  const shark = useGLTF(file('shark.glb'), false, false).scene as THREE.Group
  const figure = useGLTF(file(HIS + 'surfer.glb'), false, false)
  const data = JSON.parse(useLoader(THREE.FileLoader, file(HIS + 'surfer.json')) as string) as SurferData
  const [works] = useState<Works>({})
  use(landReady)
  use(lettering)
  return (
    <>
      <Clock session={session} />
      <Camera session={session} works={works} />
      <Lights session={session} />
      <Sea session={session} foam={foam} works={works} />
      <Land session={session} works={works} ground={{ sand, wet, light, canopy, tone, cliff, ledges, creeper }} trees={trees} tilt={tilt} bark={bark} rocks={rocks} wood={[trunkA, trunkB, twigs]} coral={coral} />
      <SurferActor session={session} figure={figure.scene as THREE.Group} data={data} skin={{ face, faceRelief, body, pores }} suit={suit} />
      <SharkActors session={session} model={shark} />
      <SprayFx session={session} />
      <Picture session={session} works={works} />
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

function Camera({ session, works }: With & { works: Works }) {
  const canvas = useThree((s) => s.gl.domElement)
  useEffect(() => session.input.watch(canvas), [session, canvas])
  useFrame(({ camera }) => {
    const mouse = session.input.takeLook()
    const lens = camera as THREE.PerspectiveCamera
    if (session.playing) session.follow.update(lens, session.real, session.time, session.sea, session.surf, session.rider, mouse)
    else titleShot(lens, session.time, BEACH)
    lens.updateMatrixWorld()
    const { elements: m } = lens.matrixWorld
    session.ears = Math.atan2(-m[8], -m[10])
    const { surf, rider } = session
    const { eyes } = session.follow
    // Riding, he is only in the water while the lip goes over him: then it is all around.
    const level = lens.position.y + (eyes.wet ? 0.6 : -9)
    works.water?.watch((x, z) => (session.playing && eyes.on ? level : session.sea.height(x, z)), surf.mode === 'wipeout' ? rider.hips.at.y + 0.1 : surf.y + 0.45)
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
    bounce.current.intensity = 2.8 * LOOK.fill
  }, Phase.light)
  return (
    <>
      <primitive object={target} />
      <directionalLight
        ref={sun} target={target} color={SUN_COLOR} intensity={SUN_STRENGTH} castShadow
        shadow-mapSize={[quality.shadow, quality.shadow]} shadow-normalBias={0.012} shadow-radius={2.5}
      >
        <orthographicCamera attach="shadow-camera" args={[-4, 4, 4, -4, 1, 60]} />
      </directionalLight>
      {/* Light thrown back off the bright sand and sea, like a photographer's reflector. */}
      <directionalLight ref={bounce} color="#fff2e2" position={[-0.45, 0.35, 1]} />
      {/* And up from below, under chins and arms. */}
      <hemisphereLight args={['#000', '#d8c39c', 1.5 * LOOK.fill]} />
    </>
  )
}

function Sea({ session, foam, works }: With & { works: Works; foam: THREE.Texture }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const { group, system: ocean } = useSystem((g) => {
    works.sky = new Sky(gl, scene, quality.sky)
    const ocean = new Ocean(gl, g, session.sea, works.sky.reflection.texture, foam, quality.ocean, quality.ripples)
    works.ocean = ocean
    new Whitewater(g, ocean.waves, quality.puffs)
    return ocean
  })
  const focus = useRef(0)
  useFrame(() => works.sky!.update(session.time), Phase.light)
  useFrame(() => {
    const { surf, playing, real } = session
    const { wave: w, mode } = surf
    // The finest part of the grid sits on the wave when it is close, otherwise under the surfer.
    const at = !playing ? 97 : w && Math.abs(w.ahead) < 14 ? surf.z - w.ahead + 1.2 : surf.z
    focus.current = Math.abs(at - focus.current) > 30 ? at : lerp(focus.current, at, damp(5, real))
    const centre = playing ? surf : { x: BEACH.x, z: 92 }
    ocean.sharks(playing ? session.sharks.all : [])
    ocean.update(gl, session.dt, session.time, { x: centre.x, z: focus.current }, {
      x: centre.x, z: centre.z, heading: surf.heading,
      visible: playing && mode !== 'wipeout' && mode !== 'wade' ? 1 - surf.dive : 0,
      trail: playing && mode === 'stand' && !surf.aloft ? 0.48 + 0.42 * Math.abs(surf.turn) : 0,
      splash: playing && mode === 'wipeout' ? Math.max(0, 0.9 - surf.modeTime) : 0,
    })
  }, Phase.ocean)
  return <primitive object={group} />
}

function Land({ session, works, ...files }: With & { works: Works } & NatureFiles) {
  const gl = useThree((s) => s.gl)
  const { group, system: reef } = useSystem((g) => {
    const { reef, land } = makeNature(gl, g, files, quality)
    works.sky!.surroundings = land
    return reef
  })
  useEffect(() => session.on((e) => {
    if (e.type === 'dive' || e.type === 'wipeout') reef.visit(session.surf.x, session.surf.z, session.surf.heading, session.time)
  }), [session, reef])
  useFrame(() => reef.update(session.time, submerged.value > 0, session.surf), Phase.effects)
  return <primitive object={group} />
}

function SurferActor({ session, figure, data, skin, suit }: With & { figure: THREE.Group; data: SurferData; skin: SkinMaps; suit: THREE.Texture | null }) {
  const { group, system: surfer } = useSystem((g) => new Surfer(g, figure, data, skin, PERSON, suit, quality.locks))
  const eye = useMemo(() => new THREE.Vector3(), [])
  const ahead = useMemo(() => new THREE.Vector3(), [])
  const shoved = useRef(-9)
  useEffect(() => {
    session.embody(bodyFor(surfer.rest))
    session.follow.eyes.brow.set(0, surfer.brow.up, -surfer.brow.out - 0.02)
    const quiet = session.input.onPress((p) => p === 'shaka' && surfer.throwShaka(session.time))
    const deaf = session.on((e) => e.type === 'rideEnd' && surfer.throwShaka(session.time + 0.35, 4))
    return () => (quiet(), deaf())
  }, [session, surfer])
  useFrame(({ camera, scene }) => {
    surfer.environment = scene.environment
    eye.copy(camera.position)
    // Nobody sees the inside of his own head; and a shaka goes to whoever is in front of him.
    const { eyes } = session.follow
    const inside = session.playing && eyes.on
    surfer.faceless = inside
    surfer.seenFrom(inside ? 9 : camera.position.distanceTo(session.playing ? eye.set(session.surf.x, session.surf.y, session.surf.z) : BEACH))
    eye.copy(camera.position)
    surfer.duck.copy(eyes.dodge).multiplyScalar(inside ? 1 : 0)
    if (inside) camera.getWorldDirection(ahead), eye.addScaledVector(ahead, 3)
    if (!session.playing) return surfer.stand(session.real, session.time, BEACH, Math.PI + 0.12, eye)
    const had = surfer.strokes
    surfer.update(session.dt, session.surf, session.rider, session.time, eye)
    if (surfer.strokes !== had) session.stroke()
    session.gait = surfer.gait
    if (session.shove.at > shoved.current) shoved.current = session.shove.at, surfer.fend(session.time, session.shove.x, session.shove.z)
  }, Phase.character)
  return <primitive object={group} />
}

function SprayFx({ session }: With) {
  const { group, system: spray } = useSystem((g) => new SprayMaker(g))
  const { group: ground, system: prints } = useSystem((g) => new Footprints(g))
  useEffect(() => session.on((e) => spray.event(e, session.surf)), [session, spray])
  useFrame(() => {
    if (!session.playing) return
    const { surf } = session
    spray.update(session.dt, session.time, surf, session.rider, submerged.value > 0)
    const trod = prints.update(session.time, surf.x, surf.z, surf.heading, session.gait, surf.mode === 'wade' && surf.speed > 0.5, surf.bottom < 0.02)
    if (trod) session.footfall(), spray.footfall(surf)
  }, Phase.effects)
  return <><primitive object={group} /><primitive object={ground} /></>
}

function SharkActors({ session, model }: With & { model: THREE.Group }) {
  const { group, system: sharks } = useSystem((g) => new SharkView(g, model))
  const at = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ camera, size }) => {
    sharks.update(session.playing ? session.sharks.all : [], submerged.value > 0)
    // A mark over the one to watch, or at the edge of the picture on the side where it is. Moved by hand: React is too slow for this.
    const mark = document.getElementById('mark')
    if (!mark) return
    const { surf } = session
    const s = surf.mode === 'wipeout' ? undefined : session.sharks.worry
    mark.hidden = !s
    if (!s) return
    at.set(s.x, s.y + 1.1, s.z).applyMatrix4(camera.matrixWorldInverse)
    const behind = at.z > -0.1
    if (behind) at.z = -0.1 // still says left or right
    at.applyMatrix4(camera.projectionMatrix)
    const side = 1 - 56 / size.width
    const x = behind ? Math.sign(at.x || 1) * side : clamp(at.x, -side, side)
    const y = clamp(behind ? -0.1 : at.y, -0.55, 0.62)
    mark.style.transform = `translate(${((x + 1) / 2) * size.width}px, ${((1 - y) / 2) * size.height}px) translate(-50%, -100%)`
    mark.lastElementChild!.textContent = `${Math.round(Math.hypot(s.x - surf.x, s.z - surf.z))} m`
  }, Phase.effects)
  return <primitive object={group} />
}

/** Draws the finished picture, and lowers its resolution when the machine cannot keep up. */
function Picture({ session, works }: With & { works: Works }) {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const setDpr = useThree((s) => s.setDpr)
  const [film] = useState(() => {
    gl.info.autoReset = false // one frame is many passes; Clock starts the count
    Object.assign(globalThis, { stage: { gl, scene, camera } }) // for the console, like `game`
    const ocean = works.ocean!
    const water = works.water = new UnderwaterPass(camera, ocean.waves, ocean.foamPatch, quality.shafts)
    return works.film = new Film(gl, scene, camera, quality.samples, water, quality.blur)
  })
  useEffect(() => film.setSize(size.width * dpr, size.height * dpr), [film, dpr, size])
  const wet = useRef(0)
  const cuts = useRef(0)
  const ready = useRef(false)
  useEffect(() => {
    // Everything the game will ever draw is got ready now, behind the title, and not when a wave is on its way.
    works.sky!.reflect()
    void film.rehearse(session.time).catch((e) => console.warn('Could not get everything ready ahead of time:', e)).then(() => {
      ready.current = true
      useGame.setState({ ready: true })
    })
  }, [film, session, works])
  const eye = useState(() => new THREE.Vector3())[0]
  const sharp = useState(() => new Sharpness())[0]
  const best = Math.min(quality.dpr, Math.sqrt(quality.pixels / (size.width * size.height)))
  useEffect(() => setDpr(best), [best, setDpr])
  useFrame((_, delta) => {
    if (!full && !document.hidden && sharp.frame(delta)) film.scale = picture.sharp = sharp.scale
    film.drip = submerged.value ? 0 : wet.current
    wet.current = submerged.value ? 1 : Math.max(0, wet.current - session.real / 1.7)
    const inside = session.playing && session.follow.eyes.on
    film.motion?.follow(session.playing ? session.surf : BEACH, session.real, inside ? 0.8 : 0)
    // An eye finds everything sharp.
    film.focus = inside ? camera.far : camera.position.distanceTo(session.playing ? eye.set(session.surf.x, session.surf.y + 1, session.surf.z) : BEACH)
    if (!ready.current) return
    if (session.follow.cuts !== cuts.current) {
      cuts.current = session.follow.cuts
      film.dissolve(session.time)
    }
    film.render(session.time)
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
        `resolution x${(viewport.dpr * picture.sharp).toFixed(2)}`,
      ].join('\n'),
    )
    seen.current = { frames: 0, since: now, worst: 0 }
  }, Phase.measure)
  return null
}
