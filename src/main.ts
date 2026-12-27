import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { Sim, clamp, lerp, openFace, smoothstep, type Mode } from './sim'
import { SUN, SUN_COLOR, SUN_STRENGTH } from './light'
import { makeSky } from './sky'
import { Ocean, Whitewater } from './ocean'
import { landHeight, makeLand, setWind } from './land'
import { Surfer } from './surfer'
import { Spray } from './spray'
import { Sound } from './audio'

declare const __COMMIT__: string
const $ = (id: string) => document.getElementById(id)!
$('build').textContent = `prototype ${__COMMIT__}`
const touch = matchMedia('(pointer: coarse)').matches
const low = location.search.includes('low') // for machines without a real graphics card

// ---- renderer and film look ----
const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(50, 1, 0.12, 4000)
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' })
renderer.toneMapping = THREE.AgXToneMapping
renderer.toneMappingExposure = 0.82
renderer.shadowMap.enabled = true
renderer.shadowMap.type = THREE.PCFShadowMap
document.body.prepend(renderer.domElement)

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: low ? 0 : 4 }))
composer.addPass(new RenderPass(scene, camera))
composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.025, 0.35, 2.8))
composer.addPass(new OutputPass())
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uDunk: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uDunk; varying vec2 vUv;
    void main() {
      vec2 uv = vUv + uDunk * 0.012 * vec2(sin(vUv.y * 14.0 + uTime * 6.0), cos(vUv.x * 11.0 + uTime * 5.0));
      vec3 c = texture2D(tDiffuse, uv).rgb;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.26);              // AgX is gentle: give back some colour
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.6); // and contrast
      c *= mix(vec3(0.97, 1.0, 1.04), vec3(1.035, 1.0, 0.955), smoothstep(0.1, 0.8, l));
      c = mix(c, vec3(0.42, 0.66, 0.68) * (0.6 + 0.6 * l), uDunk * 0.65);
      c *= 1.0 - 0.32 * dot(vUv - 0.5, vUv - 0.5) * 1.6;
      c += (fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.0, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) * 0.014;
      gl_FragColor = vec4(c, 1.0);
    }`,
})
composer.addPass(grade)

const sunLight = new THREE.DirectionalLight(SUN_COLOR, SUN_STRENGTH)
sunLight.castShadow = true
sunLight.shadow.mapSize.set(2048, 2048)
sunLight.shadow.normalBias = 0.012
sunLight.shadow.radius = 2.5
Object.assign(sunLight.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 60 })
// Light thrown back off the bright sand and sea, like a photographer's reflector.
const bounce = new THREE.DirectionalLight('#fff2e2', 2.8)
bounce.position.set(-0.45, 0.35, 1)
scene.add(sunLight, sunLight.target, bounce)

const texture = (name: string) => new THREE.TextureLoader().loadAsync(import.meta.env.BASE_URL + name)
const [skyPhoto, foamTex, sand, trees, tilt, rocks, surfer] = await Promise.all([
  texture('sky.webp'), texture('foam.webp'), texture('sand.jpg'), texture('trees.webp'), texture('trees-tilt.webp'),
  new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'rocks.glb'),
  Surfer.load(scene),
]).catch((error) => {
  $('start').textContent = 'Could not load. Refresh to try again'
  throw error
})
const sky = makeSky(renderer, scene, skyPhoto, low ? 256 : 1024)
makeLand(scene, { sand, trees, tilt, rocks }, touch ? 5000 : 12000)
const ocean = new Ocean(scene, sky, foamTex, low ? 0.5 : touch ? 0.7 : 1)
new Whitewater(scene, ocean.waveUniform, ocean.timeUniform, touch ? 700 : 1500)
const spray = new Spray(scene)
$('start').removeAttribute('disabled')
$('start').textContent = 'Paddle out'

const sim = new Sim()
Object.assign(window, { sim, surfer, camera }) // handy while tuning
let sound: Sound | undefined
let playing = false
let everCaught = false
let best = Number(localStorage.getItem('surfsup-best') ?? 0)
let newBest = false
let lastLevel = 0

function nextRound() {
  lastLevel = sim.level
  sim.reset()
}

// ---- input ----
const held = new Set<string>()
let popQueued = false
const KEYS: Record<string, string> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'paddle', KeyW: 'paddle', Space: 'pop', Enter: 'pop', KeyE: 'shaka',
}
function press(action: string) {
  held.add(action)
  if (action === 'shaka') surfer.throwShaka(performance.now() / 1000)
  if (action !== 'pop') return
  if (!playing) start()
  else if (sim.mode === 'prone') popQueued = true
  else if ((sim.mode === 'done' || sim.mode === 'wipeout') && sim.modeTime > 0.9) nextRound()
}
addEventListener('keydown', (e) => {
  if (e.code === 'KeyM' && sound) sound.muted = !sound.muted
  const action = KEYS[e.code]
  if (!action) return
  e.preventDefault()
  if (!e.repeat) press(action)
})
addEventListener('keyup', (e) => held.delete(KEYS[e.code]))
addEventListener('blur', () => held.clear())
for (const b of document.querySelectorAll<HTMLElement>('[data-action]')) {
  const action = b.dataset.action!
  b.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    b.setPointerCapture(e.pointerId)
    press(action)
  })
  for (const type of ['pointerup', 'pointercancel']) b.addEventListener(type, () => held.delete(action))
}
addEventListener('contextmenu', (e) => e.preventDefault())
$('start').addEventListener('click', () => start())
$('result').addEventListener('click', () => press('pop'))

function start() {
  if (playing) return
  playing = true
  sim.reset()
  $('fade').classList.add('go')
  camera.fov = 60
  document.body.classList.add('playing')
  sound = new Sound()
  sound.resume()
}

// ---- camera ----
let side = 1 // direction of the open face: +1 is the rider's left
const camOffset = new THREE.Vector3(0, 1.4, 4)
const camLook = new THREE.Vector3(0, 0.8, -8)
const wantOffset = new THREE.Vector3()
const wantLook = new THREE.Vector3()
const BEACH = new THREE.Vector3(0.5, 0, 109.5)
BEACH.y = landHeight(BEACH.x, BEACH.z)
let shake = 0

function beachCamera(time: number) {
  const portrait = camera.aspect < 1
  const drift = Math.sin(time * 0.11)
  // He stands to the right of the title, with the break behind him.
  const off = portrait ? new THREE.Vector3(-0.2 + drift * 0.3, 1.25, 4.6) : new THREE.Vector3(-1.25 + drift * 0.45, 1.35, 3.5)
  camera.position.copy(BEACH).add(off)
  camera.lookAt(BEACH.x + (portrait ? 0 : -1.0), BEACH.y + (portrait ? 0.75 : 1.12), BEACH.z)
  camera.fov = portrait ? 50 : 42
  camera.updateProjectionMatrix()
}

function updateCamera(dt: number, time: number) {
  const { mode, x, y, z } = sim
  const w = sim.nearest
  if (mode === 'prone' && w && !sim.caught) side = x >= w.peakX ? 1 : -1
  if (mode === 'stand' && Math.abs(sim.vx) > 2.5) side = Math.sign(sim.vx)
  let rate = 3.2
  if (mode === 'sit') {
    wantOffset.set(0.9, 1.35, 3.7)
    wantLook.set(-0.5, 0.75, -9)
  } else if (mode === 'prone' || (mode === 'done' && sim.rideTime === 0)) {
    wantOffset.set(-side * 3.0, 1.15, 3.5)
    wantLook.set(side * 1.1, 0.45, -1.4)
  } else if (mode === 'stand') {
    if (sim.inBarrel) {
      // Look back into the tube from just in front of him.
      wantOffset.set(side * 3.1, 0.75, 1.5)
      wantLook.set(-side * 1.2, 0.75, -0.5)
    } else {
      // Side on, like a photographer in the channel: foam chasing on one side, open face on the other.
      wantOffset.set(side * 1.9, 0.9, 4.2)
      wantLook.set(-side * 0.9, 0.95, -0.6)
    }
    rate = 4
  } else if (mode === 'done') {
    // Swing round in front of him for the shaka, always from the side where the sun is out of the lens.
    wantOffset.set(1.5 + Math.sin(time * 0.4) * 0.3, 1.5, 3.1)
    wantLook.set(-0.1, 0.72, 0)
    rate = 2.4
  } else {
    wantOffset.set(-side * 4, 2.2, 5)
    wantLook.set(0, 0.4, 0)
    rate = 1.8
  }
  const k = 1 - Math.exp(-dt * rate)
  camOffset.lerp(wantOffset, k)
  camLook.lerp(wantLook, k)
  const open = w ? openFace(w, x) : 99
  const rumble = mode === 'stand' ? 0.012 * smoothstep(5, 9, sim.speed) + 0.03 * (1 - smoothstep(-1, 5, open)) : 0
  shake = lerp(shake, mode === 'wipeout' ? 0.2 * Math.exp(-sim.modeTime * 2.5) : rumble, 1 - Math.exp(-dt * 10))
  camera.position.set(x + camOffset.x, y + camOffset.y, z + camOffset.z)
  camera.position.y = Math.max(camera.position.y, sim.height(camera.position.x, camera.position.z) + 0.55)
  camera.position.x += Math.sin(time * 37) * shake
  camera.position.y += Math.sin(time * 43 + 1) * shake
  camera.lookAt(x + camLook.x, y + camLook.y, z + camLook.z)
  camera.rotateZ(mode === 'stand' ? sim.turn * 0.06 : 0)
  const portrait = clamp(1.2 - camera.aspect, 0, 0.7) * 22
  const fov = portrait + (mode === 'stand' ? 54 + 18 * smoothstep(4, 9, sim.speed) : mode === 'done' ? 44 : sim.caught ? 46 : 52)
  camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 3.5))
  camera.updateProjectionMatrix()
}

// ---- effects ----
let sprayDebt = 0
function updateSpray(dt: number) {
  if (sim.mode !== 'stand') return
  const fx = Math.sin(sim.heading)
  const fz = Math.cos(sim.heading)
  // The rail that is dug into the face peels up a sheet of water; hard turns throw a fan off the tail.
  const rail = fx > 0 ? 1 : -1
  const turn = Math.abs(sim.turn)
  sprayDebt = Math.min(sprayDebt + dt * sim.speed * (22 + 80 * turn), 90)
  for (; sprayDebt > 1; sprayDebt--) {
    const fan = Math.random() < turn * 1.2
    const along = fan ? -0.95 : 0.35 - Math.random() * 1.3
    const s = fan ? -Math.sign(sim.turn) : rail
    const x = sim.x + fx * along + fz * s * 0.27
    const z = sim.z + fz * along - fx * s * 0.27
    const out = fan ? 1.6 + 2.6 * turn : 0.9
    const up = fan ? 1.6 + 2.4 * turn : 0.5 + 0.13 * sim.speed
    spray.emit(x, sim.height(x, z) + 0.02, z, sim.vx * 0.45 + fz * s * out, up, sim.vz * 0.6 - fx * s * out, fan ? 0.9 : 0.45)
  }
}

function onModeChange(from: Mode, time: number) {
  if (sim.mode === 'stand') {
    everCaught = true
    sound?.thump()
  }
  if (sim.mode === 'wipeout') {
    sound?.thump()
    for (let i = 0; i < 500; i++) spray.emit(sim.x, sim.y + 0.2, sim.z, sim.vx * 0.4, 3, sim.vz * 0.5, 2.6)
  }
  if (from === 'stand' && sim.mode === 'done') surfer.throwShaka(time + 0.35, 5)
  if (from === 'stand') {
    newBest = sim.rideDistance > best
    if (newBest) {
      best = sim.rideDistance
      localStorage.setItem('surfsup-best', String(best))
    }
  }
}

// ---- on-screen text ----
const set = (id: string, text: string) => {
  if ($(id).textContent !== text) $(id).textContent = text
}
const key = touch
  ? { paddle: 'PADDLE', pop: 'POP UP', left: '◀', right: '▶' }
  : { paddle: '↑', pop: 'SPACE', left: '←', right: '→' }

function updateHud() {
  const { mode } = sim
  const w = sim.nearest
  const gap = w ? sim.z - w.z : 99
  const along = side > 0 ? key.left : key.right
  let hint = ''
  let urgent = false
  if (mode === 'sit') {
    urgent = !everCaught && gap < 19 && gap > 9
    hint = urgent ? `Now! Hold ${key.paddle}` : gap < 45 ? `Here it comes. Hold ${key.paddle} just before it reaches you` : 'Watch the horizon'
  } else if (mode === 'prone') {
    urgent = sim.caught
    hint = sim.caught ? `${key.pop}!` : sim.arms <= 0 ? 'Arms are done…' : 'Keep paddling. Feel it lift you'
  } else if (mode === 'stand') {
    if (sim.inBarrel) hint = 'BARREL!'
    else if (sim.rideTime < 2.5) hint = `Turn along the wave: ${along}`
    urgent = sim.inBarrel
  }
  set('hint', hint)
  $('hint').classList.toggle('urgent', urgent)
  $('arms').style.visibility = mode === 'prone' ? 'visible' : 'hidden'
  $('armsFill').style.transform = `scaleX(${sim.arms})`
  $('ride').style.visibility = mode === 'stand' ? 'visible' : 'hidden'
  set('speed', String(Math.round(sim.speed * 3.6)))
  set('distance', `${Math.round(sim.rideDistance)} m`)
  set('best', best ? `Best ride ${Math.round(best)} m` : '')

  const over = (mode === 'done' || mode === 'wipeout') && sim.modeTime > 0.7
  $('result').classList.toggle('show', over)
  if (over) {
    set('resultText', sim.message)
    const barrel = sim.barrelTime > 0.3 ? ` · ${sim.barrelTime.toFixed(1)} s in the barrel` : ''
    set('stats', sim.rideTime > 0 ? `${Math.round(sim.rideDistance)} m · top speed ${Math.round(sim.topSpeed * 3.6)} km/h${barrel}` : '')
    set('record', sim.level > lastLevel ? 'The next wave is bigger and faster' : newBest && sim.rideTime > 0 ? 'Your best ride yet' : '')
    set('again', touch ? 'Tap for the next wave' : 'SPACE for the next wave')
  }
}

// ---- loop ----
let quality = 1
function resize() {
  const ratio = Math.min(devicePixelRatio, touch ? 1.5 : 2) * quality
  renderer.setPixelRatio(ratio)
  renderer.setSize(innerWidth, innerHeight)
  composer.setPixelRatio(ratio)
  composer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
}
addEventListener('resize', resize)
resize()

// Trade a little sharpness for smoothness on slower machines.
let frames = 0
let since = performance.now()
addEventListener('visibilitychange', () => {
  frames = 0
  since = performance.now()
})
function keepSmooth(now: number) {
  if (low || location.search.includes('full')) return
  frames++
  if (now - since < 1500) return
  const ms = (now - since) / frames
  frames = 0
  since = now
  const next = clamp(ms > 24 ? quality * 0.82 : ms < 13 ? quality * 1.08 : quality, 0.45, 1)
  if (Math.abs(next - quality) > 0.02) {
    quality = next
    resize()
  }
}

const STEP = 1 / 120
let last = 0
let pending = 0
let slow = 1
let focusZ = 0
let dunk = 0
const eye = new THREE.Vector3()
renderer.setAnimationLoop((ms) => {
  keepSmooth(ms)
  const time = ms / 1000
  const real = Math.min(time - last, 0.1)
  last = time
  // Time stretches for a moment as the wave picks you up.
  const lifted = playing && sim.mode === 'prone' && sim.caught
  slow = lerp(slow, lifted ? 0.45 : 1, 1 - Math.exp(-real * (lifted ? 10 : 6)))
  const dt = real * slow

  pending += dt
  while (pending >= STEP) {
    pending -= STEP
    const from = sim.mode
    sim.step(STEP, playing
      ? { paddle: held.has('paddle'), popUp: popQueued, steer: Number(held.has('left')) - Number(held.has('right')) }
      : { paddle: false, popUp: false, steer: 0 })
    popQueued = false
    if (playing && sim.mode !== from) onModeChange(from, time)
  }
  if (sim.mode === 'wipeout' && sim.modeTime > 3) nextRound()
  if (sim.mode === 'done' && sim.modeTime > (sim.rideTime > 0 ? 7 : 4)) nextRound()

  setWind(time)
  updateSpray(dt)
  spray.update(dt)
  if (playing) {
    updateCamera(real, time)
    surfer.update(dt, sim, time, eye.copy(camera.position))
  } else {
    beachCamera(time)
    surfer.stand(real, time, BEACH, 0.12, eye.copy(camera.position))
  }
  const w = sim.nearest
  const focus = !playing ? 97 : w && Math.abs(w.z - sim.z) < 14 ? w.z + 1.2 : sim.z
  focusZ = Math.abs(focus - focusZ) > 30 ? focus : lerp(focusZ, focus, 1 - Math.exp(-real * 5))
  const centre = playing ? sim : { x: BEACH.x, z: 92 }
  ocean.update(renderer, dt, time, sim.waves, { x: centre.x, z: focusZ }, {
    x: centre.x, z: centre.z, heading: sim.heading,
    visible: playing && sim.mode !== 'wipeout' ? 1 : 0,
    trail: playing && sim.mode === 'stand' ? 0.7 + 0.3 * Math.abs(sim.turn) : 0,
    splash: playing && sim.mode === 'wipeout' ? Math.max(0, 0.9 - sim.modeTime) : 0,
  })
  const subject = playing ? eye.set(sim.x, sim.y + 0.6, sim.z) : eye.copy(BEACH).setY(BEACH.y + 0.9)
  sunLight.target.position.copy(subject)
  sunLight.position.copy(subject).addScaledVector(SUN, 25)

  dunk = playing && sim.mode === 'wipeout' ? smoothstep(0.25, 0.5, sim.modeTime) * (1 - smoothstep(1.0, 1.7, sim.modeTime)) : 0
  grade.uniforms.uDunk.value = dunk
  grade.uniforms.uTime.value = time % 100
  if (playing) {
    sound?.update(sim)
    updateHud()
  }
  composer.render()
})
