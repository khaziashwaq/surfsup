import * as THREE from 'three'
import { Sim, clamp, lerp, openFace, smoothstep, waveSize, type Mode } from './sim'
import { Water, SUN } from './water'
import { Surfer } from './surfer'
import { Spray } from './spray'
import { Sound } from './audio'

// PROTOTYPE: one job, to find out whether catching a wave feels good.
declare const __COMMIT__: string
const $ = (id: string) => document.getElementById(id)!
$('build').textContent = `prototype ${__COMMIT__}`

const scene = new THREE.Scene()
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1500)
const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
document.body.prepend(renderer.domElement)

const sunLight = new THREE.DirectionalLight('#ffd9a8', 2.4)
sunLight.position.copy(SUN).multiplyScalar(50)
const fill = new THREE.DirectionalLight('#cfe6ff', 1.4)
fill.position.set(-10, 25, 40)
scene.add(sunLight, fill, new THREE.HemisphereLight('#ffe0c4', '#2a7a88', 1.8))

const water = new Water(scene)
const surfer = new Surfer(scene)
const spray = new Spray(scene)
addBeach()

function addBeach() {
  const sand = new THREE.Mesh(new THREE.PlaneGeometry(900, 160, 1, 1), new THREE.MeshStandardMaterial({ color: '#e9c08f', roughness: 1 }))
  sand.rotation.x = -Math.PI / 2 - 0.05
  sand.position.set(0, 3.2, 172)
  scene.add(sand)
  const hills = new THREE.MeshStandardMaterial({ color: '#5d7f6b', roughness: 1, flatShading: true })
  for (const [x, z, r, h] of [[-330, 120, 90, 60], [-250, 170, 80, 38], [320, 110, 95, 70], [240, 170, 85, 40], [-90, 260, 110, 34], [80, 270, 120, 42]]) {
    const hill = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), hills)
    hill.scale.set(r, h, r * 0.8)
    hill.position.set(x, -4, z)
    scene.add(hill)
  }
}

const sim = new Sim()
Object.assign(window, { sim }) // handy while tuning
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
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'paddle', KeyW: 'paddle', Space: 'pop', Enter: 'pop',
}
function press(action: string) {
  held.add(action)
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
  document.body.classList.add('playing')
  sound = new Sound()
  sound.resume()
}

// ---- camera ----
let side = 1 // direction of the open face: +1 is the rider's left
const camOffset = new THREE.Vector3(0, 2, 5.5)
const camLook = new THREE.Vector3(0, 1, -12)
const wantOffset = new THREE.Vector3()
const wantLook = new THREE.Vector3()
let shake = 0

function updateCamera(dt: number, time: number) {
  const { mode, x, y, z } = sim
  const w = sim.nearest
  if (mode === 'prone' && w && !sim.caught) side = x >= w.peakX ? 1 : -1
  if (mode === 'stand' && Math.abs(sim.vx) > 2.5) side = Math.sign(sim.vx)
  let rate = 3.2
  if (mode === 'sit') {
    wantOffset.set(0, 1.9, 5)
    wantLook.set(0, 0.6, -12)
  } else if (mode === 'prone' || (mode === 'done' && sim.rideTime === 0)) {
    wantOffset.set(-side * 4.4, 1.9, 4.6)
    wantLook.set(side * 1.6, 0.6, -1.8)
  } else if (mode === 'stand') {
    wantOffset.set(-side * 5, sim.inBarrel ? 1.3 : 1.9, 3.1)
    wantLook.set(side * 5, 0.7, -0.5)
    rate = 4
  } else {
    wantOffset.set(-side * 5.5, 3.2, 6)
    wantLook.set(0, 0.4, 0)
    rate = 1.6
  }
  const k = 1 - Math.exp(-dt * rate)
  camOffset.lerp(wantOffset, k)
  camLook.lerp(wantLook, k)
  const open = w ? openFace(w, x) : 99
  const rumble = mode === 'stand' ? 0.025 * smoothstep(5, 9, sim.speed) + 0.05 * (1 - smoothstep(-1, 5, open)) : 0
  shake = lerp(shake, mode === 'wipeout' ? 0.22 * Math.exp(-sim.modeTime * 2.5) : rumble, 1 - Math.exp(-dt * 10))
  camera.position.set(x + camOffset.x, y + camOffset.y, z + camOffset.z)
  camera.position.y = Math.max(camera.position.y, sim.height(camera.position.x, camera.position.z) + 0.8)
  camera.position.x += Math.sin(time * 37) * shake
  camera.position.y += Math.sin(time * 43 + 1) * shake
  camera.lookAt(x + camLook.x, y + camLook.y, z + camLook.z)
  camera.rotateZ(mode === 'stand' ? sim.turn * 0.05 : 0)
  const portrait = clamp(1.2 - camera.aspect, 0, 0.7) * 22
  const fov = portrait + (mode === 'stand' ? 60 + 20 * smoothstep(4, 9, sim.speed) : sim.caught ? 52 : 58)
  camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 3.5))
  camera.updateProjectionMatrix()
}

// ---- effects ----
let sprayDebt = 0
function updateSpray(dt: number) {
  for (const w of sim.waves) {
    if (w.out <= 0 || Math.abs(w.z - sim.z) > 60) continue
    const size = waveSize(w)
    for (const s of [-1, 1]) {
      if (Math.random() > dt * 70) continue
      const edge = w.peakX + s * Math.sqrt((w.out + 2) ** 2 - 4)
      const px = edge - s * Math.random() * 9
      spray.emit(px, size * (0.5 + Math.random() * 0.5), w.z + 1 + Math.random() * 1.2, s, 1.6, 3.5, 1.3)
    }
  }
  if (sim.mode === 'stand') {
    sprayDebt += dt * sim.speed * (3 + 16 * Math.abs(sim.turn))
    const fx = Math.sin(sim.heading)
    const fz = Math.cos(sim.heading)
    for (; sprayDebt > 1; sprayDebt--) {
      const out = -sim.turn * 2.4
      spray.emit(sim.x - fx, sim.y + 0.1, sim.z - fz, sim.vx * 0.3 + fz * out, 1.2 + Math.abs(sim.turn) * 1.8, sim.vz * 0.4 - fx * out, 0.5)
    }
  }
}

function onModeChange(from: Mode) {
  if (sim.mode === 'stand') {
    everCaught = true
    sound?.thump()
  }
  if (sim.mode === 'wipeout') {
    sound?.thump()
    for (let i = 0; i < 160; i++) spray.emit(sim.x, sim.y + 0.2, sim.z, sim.vx * 0.4, 3, sim.vz * 0.5, 2.6)
  }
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
const touch = matchMedia('(pointer: coarse)').matches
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
function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
}
addEventListener('resize', resize)
resize()

const STEP = 1 / 120
let last = 0
let pending = 0
let slow = 1
let focusZ = 0
renderer.setAnimationLoop((ms) => {
  const time = ms / 1000
  const real = Math.min(time - last, 0.1)
  last = time
  // Time stretches for a moment as the wave picks you up.
  const lifted = sim.mode === 'prone' && sim.caught
  slow = lerp(slow, lifted ? 0.45 : 1, 1 - Math.exp(-real * (lifted ? 10 : 6)))
  const dt = real * slow

  if (playing) {
    pending += dt
    while (pending >= STEP) {
      pending -= STEP
      const from = sim.mode
      sim.step(STEP, {
        paddle: held.has('paddle'),
        popUp: popQueued,
        steer: Number(held.has('left')) - Number(held.has('right')),
      })
      popQueued = false
      if (sim.mode !== from) onModeChange(from)
    }
    if (sim.mode === 'wipeout' && sim.modeTime > 3) nextRound()
    if (sim.mode === 'done' && sim.modeTime > 5) nextRound()
  }

  updateSpray(dt)
  spray.update(dt)
  surfer.update(dt, sim, time)
  updateCamera(real, time)
  const w = sim.nearest
  const focus = w && Math.abs(w.z - sim.z) < 14 ? w.z + 1 : sim.z
  focusZ = Math.abs(focus - focusZ) > 30 ? focus : lerp(focusZ, focus, 1 - Math.exp(-real * 5))
  water.update(time, sim.waves, sim.x, focusZ)
  sound?.update(sim)
  if (playing) updateHud()
  renderer.render(scene, camera)
})
