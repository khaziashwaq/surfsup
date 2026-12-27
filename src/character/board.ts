import * as THREE from 'three'

/** An 8 ft soft-top, lofted from real-ish outline, rocker and rail curves. Deck is at y = 0.075 mid-board. */
export const DECK = 0.075
const L = 1.22
const halfWidth = (t: number) => 0.285 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t + 0.04) / 1.04, 2.6)), t > 0 ? 0.62 : 0.42)
const rocker = (t: number) => (t > 0 ? 0.15 * t ** 3 : 0.045 * t * t)

/** How high the top of the board is at a point on it, and how far out its rail; undefined beyond its edge. */
export function deckAt(x: number, z: number) {
  const t = z / L
  if (Math.abs(t) >= 1) return undefined
  const w = halfWidth(t) + 0.002
  const c = Math.abs(x) / w
  if (c >= 1) return undefined
  const s = Math.sqrt(1 - c ** (2 / 0.62))
  const th = 0.04 * Math.sqrt(Math.max(0, 1 - Math.abs(t) ** 5)) + 0.004
  return { top: s ** 0.8 * th * (1 - 0.18 * c * c) + rocker(t) + DECK - 0.04, rail: w }
}

export function makeBoard() {
  const RINGS = 72
  const SIDES = 36
  const pos: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  for (let i = 0; i <= RINGS; i++) {
    const t = -Math.cos((i / RINGS) * Math.PI)
    const w = halfWidth(t) + 0.002
    const th = 0.04 * Math.pow(Math.max(0, 1 - Math.abs(t) ** 5), 0.5) + 0.004
    for (let j = 0; j <= SIDES; j++) {
      const a = (j / SIDES) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      const x = Math.sign(c) * Math.abs(c) ** 0.62 * w
      const y = Math.sign(s) * Math.abs(s) ** 0.8 * th * (s > 0 ? 1 - 0.18 * (x / w) ** 2 : 0.85)
      pos.push(x, y + rocker(t) + DECK - 0.04, t * L)
      uv.push(0.25 + (x / 0.6) * 0.5 + (s < 0 ? 0.5 : 0), t * 0.5 + 0.5)
      if (i < RINGS && j < SIDES) {
        const k = i * (SIDES + 1) + j
        idx.push(k, k + 1, k + SIDES + 1, k + 1, k + SIDES + 2, k + SIDES + 1)
      }
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  const board = new THREE.Group()
  const { map, bump } = artwork()
  const deck = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ map, bumpMap: bump, bumpScale: 0.6, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.3 }))
  deck.castShadow = deck.receiveShadow = true
  board.add(deck)

  const fin = new THREE.Shape()
  fin.moveTo(0.06, 0)
  fin.bezierCurveTo(0.03, -0.06, -0.02, -0.12, -0.08, -0.13)
  fin.bezierCurveTo(-0.06, -0.08, -0.06, -0.04, -0.055, 0)
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.006, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 1 })
  const finMat = new THREE.MeshPhysicalMaterial({ color: '#12333c', roughness: 0.25, clearcoat: 1 })
  for (const [x, z] of [[0, -1.0], [0.15, -0.78], [-0.15, -0.78]]) {
    const f = new THREE.Mesh(finGeo, finMat)
    f.rotation.y = -Math.PI / 2
    f.position.set(x + 0.003, 0.02, z)
    f.castShadow = true
    board.add(f)
  }
  return board
}

function artwork() {
  const W = 1024
  const H = 2048
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  const g = c.getContext('2d')!
  const y = (t: number) => H - t * H // t: 0 tail, 1 nose
  g.fillStyle = '#efe3c8'
  g.fillRect(0, 0, W, H)
  const bands: [number, number, string][] = [[0.62, 0.05, '#0f5a63'], [0.678, 0.05, '#e9a13b'], [0.736, 0.05, '#d9583b']]
  for (const [t, h, col] of bands) {
    g.fillStyle = col
    g.beginPath()
    for (let x = 0; x <= 512; x += 8) {
      const bow = 0.05 * ((x - 256) / 256) ** 2
      g.lineTo(x, y(t + h - bow))
    }
    for (let x = 512; x >= 0; x -= 8) g.lineTo(x, y(t - 0.05 * ((x - 256) / 256) ** 2))
    g.fill()
  }
  g.fillStyle = 'rgb(90 60 35 / 0.55)'
  g.fillRect(253, 0, 6, H)
  // Slick underside.
  g.fillStyle = '#0f5a63'
  g.fillRect(512, 0, 512, H)
  g.fillStyle = '#e9a13b'
  g.fillRect(740, 0, 56, H)
  // Wax, scuffs and grime, so it looks surfed.
  // Maker's mark, drawn mirrored because the deck is seen from above.
  g.save()
  g.translate(256, y(0.86))
  g.scale(-1, 1)
  g.textAlign = 'center'
  g.fillStyle = '#0f5a63'
  g.font = 'italic 800 58px Inter, "Helvetica Neue", Arial, sans-serif'
  g.fillText('Surfs Up', 0, 0)
  g.font = '600 17px Inter, "Helvetica Neue", Arial, sans-serif'
  g.fillText('H A N D  S H A P E D   8 \u2032 0 \u2033', 0, 30)
  g.restore()
  for (let i = 0; i < 5200; i++) {
    const x = 256 + (Math.random() + Math.random() - 1) * 190
    const yy = y(0.14 + (Math.random() + Math.random()) * 0.25)
    g.fillStyle = `rgb(255 252 240 / ${0.02 + Math.random() * 0.06})`
    g.beginPath()
    g.ellipse(x, yy, 3 + Math.random() * 9, 2 + Math.random() * 5, Math.random() * 3, 0, 7)
    g.fill()
  }
  for (let i = 0; i < 700; i++) {
    g.strokeStyle = `rgb(70 55 40 / ${Math.random() * 0.13})`
    g.beginPath()
    const x = Math.random() * 512
    const yy = Math.random() * H
    g.moveTo(x, yy)
    g.lineTo(x + (Math.random() - 0.5) * 26, yy + (Math.random() - 0.5) * 60)
    g.stroke()
  }
  const map = new THREE.CanvasTexture(c)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const b = document.createElement('canvas')
  b.width = b.height = 512
  const k = b.getContext('2d')!
  k.fillStyle = '#808080'
  k.fillRect(0, 0, 512, 512)
  for (let i = 0; i < 16000; i++) {
    const s = 90 + Math.random() * 90
    k.fillStyle = `rgb(${s} ${s} ${s} / 0.5)`
    k.fillRect(Math.random() * 512, Math.random() * 512, 2, 1.2)
  }
  return { map, bump: new THREE.CanvasTexture(b) }
}

const PLUG = new THREE.Vector3(0, 0.1, -1.06)

/** The cord from his back ankle to the tail, trailing its slack in the wake. */
export class Leash {
  private static POINTS = 26
  private static SIDES = 6
  readonly mesh: THREE.Mesh
  private at = Array.from({ length: Leash.POINTS }, () => new THREE.Vector3())
  private a = new THREE.Vector3()
  private b = new THREE.Vector3()
  private dir = new THREE.Vector3()
  private u = new THREE.Vector3()
  private v = new THREE.Vector3()

  constructor() {
    const { POINTS, SIDES } = Leash
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(POINTS * SIDES * 3), 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(POINTS * SIDES * 3), 3))
    const idx: number[] = []
    for (let i = 0; i < POINTS - 1; i++) for (let j = 0; j < SIDES; j++) {
      const k = i * SIDES + j
      const n = i * SIDES + ((j + 1) % SIDES)
      idx.push(k, n, k + SIDES, n, n + SIDES, k + SIDES)
    }
    geo.setIndex(idx)
    this.mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: '#0d2226', roughness: 0.3, clearcoat: 0.6 }))
    this.mesh.castShadow = true
    this.mesh.frustumCulled = false
  }

  update(root: THREE.Object3D, board: THREE.Object3D, foot: THREE.Object3D, time: number, loose: boolean, under: number) {
    this.mesh.visible = true
    const { a, b, at, dir, u, v } = this
    root.worldToLocal(a.setFromMatrixPosition(foot.matrixWorld))
    a.y += 0.06
    a.z -= 0.04
    root.worldToLocal(board.localToWorld(b.copy(PLUG)))
    const slack = Math.max(0.15, 2.1 - a.distanceTo(b)) * (loose ? 0.15 : 0.34 - 0.2 * under)
    const n = at.length
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1)
      const p = at[i]
      const bow = 4 * t * (1 - t)
      p.lerpVectors(a, b, t)
      p.z -= slack * bow
      p.x += Math.sin(t * 7 + time * 3.1) * 0.09 * bow + 0.16 * bow
      p.y += Math.sin(t * 11 - time * 5) * 0.012 * bow - bow * (loose ? 0.05 : 0.16)
      // Lie on the deck, not through it; float where there is no board.
      if (!loose && under < 0.5) p.y = Math.max(p.y, p.z > -1.24 && Math.abs(p.x) < 0.26 && a.y > 0 ? DECK + 0.02 : a.y > 0 ? 0.015 : -1)
    }
    const pos = this.mesh.geometry.attributes.position as THREE.BufferAttribute
    const nor = this.mesh.geometry.attributes.normal as THREE.BufferAttribute
    for (const p of at) root.localToWorld(p)
    for (let i = 0; i < n; i++) {
      dir.subVectors(at[Math.min(i + 1, n - 1)], at[Math.max(i - 1, 0)]).normalize()
      u.set(0, 1, 0).addScaledVector(dir, -dir.y).normalize()
      v.crossVectors(dir, u)
      for (let j = 0; j < Leash.SIDES; j++) {
        const w = (j / Leash.SIDES) * Math.PI * 2
        const c = Math.cos(w)
        const s = Math.sin(w)
        const k = i * Leash.SIDES + j
        nor.setXYZ(k, u.x * c + v.x * s, u.y * c + v.y * s, u.z * c + v.z * s)
        pos.setXYZ(k, at[i].x + nor.getX(k) * 0.0038, at[i].y + nor.getY(k) * 0.0038, at[i].z + nor.getZ(k) * 0.0038)
      }
    }
    pos.needsUpdate = nor.needsUpdate = true
  }
}
