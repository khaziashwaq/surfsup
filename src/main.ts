import * as THREE from 'three'

// Placeholder scene: proves the deploy pipeline and WebGL work. Not game code.
document.querySelector('#build')!.textContent =
  (import.meta.env.VITE_COMMIT ?? 'local').slice(0, 7)

const sky = new THREE.Color('#f7b98b')
const scene = new THREE.Scene()
scene.background = sky
scene.fog = new THREE.Fog(sky, 30, 90)

const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200)
camera.position.set(0, 5, 14)
camera.lookAt(0, 1, -20)

const sun = new THREE.DirectionalLight('#ffe2b8', 3)
sun.position.set(-10, 12, -20)
scene.add(sun, new THREE.HemisphereLight('#ffd9b8', '#0b5a75', 2))

const geometry = new THREE.PlaneGeometry(200, 120, 120, 100).rotateX(-Math.PI / 2)
geometry.translate(0, 0, -40)
const water = new THREE.Mesh(
  geometry,
  new THREE.MeshStandardMaterial({ color: '#14839b', roughness: 0.4, flatShading: true }),
)
scene.add(water)

const renderer = new THREE.WebGLRenderer({ antialias: true })
renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
document.body.append(renderer.domElement)

function resize() {
  renderer.setSize(innerWidth, innerHeight)
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
}
addEventListener('resize', resize)
resize()

const position = geometry.attributes.position
renderer.setAnimationLoop((ms) => {
  const t = ms / 1000
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const z = position.getZ(i)
    position.setY(i, Math.sin(z * 0.35 - t * 1.4) * 0.8 + Math.sin(x * 0.3 + z * 0.2 + t) * 0.3)
  }
  position.needsUpdate = true
  renderer.render(scene, camera)
})
