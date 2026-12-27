import RAPIER from '@dimforge/rapier3d-compat'
import { G, clamp, type Vec3 } from '../core/math.ts'
import type { OceanSampler } from '../ocean/types.ts'
import type { LooseBodies, SurfPhysics } from './SurfPhysics.ts'

type Rot = { x: number; y: number; z: number; w: number }
const LEASH = 2.4
const WATER = 1000 // kg per cubic metre

/** Where a body meets the water: points spread over it, each holding a share of its volume. */
type Float = { body: RAPIER.RigidBody; points: Vec3[]; volume: number; radius: number; drag: number }

/**
 * Wipeouts. Rider and board become rigid bodies joined by a leash, floated, dragged and rolled by
 * the same water that OceanSampler describes to everything else. Nothing here is keyframed.
 */
export class Tumble implements LooseBodies {
  private world = new RAPIER.World({ x: 0, y: -G, z: 0 })
  private sea: OceanSampler
  private floats: Float[] = []
  private time = 0
  private water: Vec3 = { x: 0, y: 0, z: 0 }

  static async load(sea: OceanSampler) {
    await RAPIER.init()
    return new Tumble(sea)
  }

  private constructor(sea: OceanSampler) {
    this.sea = sea
    // The sand slopes up to the beach; see sandHeight().
    const tilt = Math.atan(0.029) / 2
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(400, 1, 200).setTranslation(0, -1 - 104 * 0.029, 0).setRotation({ x: -Math.sin(tilt), y: 0, z: 0, w: Math.cos(tilt) }).setFriction(0.8),
    )
  }

  /** Runs a wipeout nobody sees, so the first real one does not stall while the engine compiles. */
  rehearse(from: SurfPhysics) {
    this.start(from)
    for (let i = 0; i < 30; i++) this.step(1 / 60)
    this.clear()
  }

  start(from: SurfPhysics) {
    this.clear()
    this.time = 0
    const { x, y, z, vx, vz, heading } = from
    const rotation = { x: 0, y: Math.sin(heading / 2), z: 0, w: Math.cos(heading / 2) }
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    const make = (height: number, up: number, spin: number, roll: number, share: number) =>
      this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y + height, z).setRotation(rotation).setLinvel(vx * share, up, vz * share)
          // Pitching over the nose, with a little roll off the rail.
          .setAngvel({ x: fz * spin + fx * roll, y: roll * 0.4, z: -fx * spin + fz * roll }).setCanSleep(false).setCcdEnabled(true),
      )
    const side = Math.sign(from.turn) || (Math.random() < 0.5 ? -1 : 1)
    const rider = make(0.75, 2.4, 3.6, side * 1.5, 1.05)
    this.world.createCollider(RAPIER.ColliderDesc.capsule(0.52, 0.19).setMass(76).setFriction(0.4), rider)
    const board = make(0.02, 1.2, -1.2, side * 3, 0.75)
    // Lighter than the water it has to push out of its way, so it swings about as if heavier than it is.
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(0.27, 0.04, 1.2).setMass(11).setFriction(0.3).setRestitution(0.2), board)
    this.world.createImpulseJoint(RAPIER.JointData.rope(LEASH, { x: 0, y: -0.75, z: 0 }, { x: 0, y: 0.05, z: -1.1 }), rider, board, true)
    this.floats = [
      { body: rider, points: [-0.55, -0.2, 0.2, 0.55].map((py) => ({ x: 0, y: py, z: 0 })), volume: 0.074, radius: 0.2, drag: 260 },
      { body: board, points: [-1, -0.35, 0.35, 1].flatMap((pz) => [-0.2, 0.2].map((px) => ({ x: px, y: 0, z: pz }))), volume: 0.075, radius: 0.09, drag: 70 },
    ]
  }

  step(dt: number) {
    this.time += dt
    const { sea, water } = this
    // The falling lip drives everything down before it lets go.
    const plunge = 1.2 * Math.exp(-((this.time / 0.9) ** 4))
    this.floats.forEach((f, which) => {
      const { body } = f
      body.resetForces(true)
      body.resetTorques(true)
      const at = body.translation()
      const q = body.rotation()
      const v = body.linvel()
      const w = body.angvel()
      const n = f.points.length
      // Held under at first, then he swims for the light.
      const lift = which === 0 ? (this.time < 1.1 ? 0.5 : 1.3) : 1
      for (const p of f.points) {
        const r = rotate(p, q)
        const x = at.x + r.x
        const y = at.y + r.y
        const z = at.z + r.z
        const under = sea.height(x, z) - y
        const wet = clamp(under / (2 * f.radius) + 0.5, 0, 1)
        if (wet === 0) continue
        sea.velocity(x, z, water)
        const calm = Math.exp(-Math.max(under, 0) / 2.5)
        // White water is full of eddies about as big as he is.
        const churn = sea.turbulence(x, z) * 3.4 * calm
        const t = this.time * 5
        const wx = water.x * calm + churn * Math.sin(z * 2.1 + t)
        const wy = water.y * calm + churn * (Math.sin(x * 1.9 - t * 1.3 + 2) - plunge)
        const wz = water.z * calm + churn * 0.6 * Math.sin(y * 2.3 + t * 0.8 + 4)
        const k = (f.drag * wet) / n
        body.addForceAtPoint(
          {
            x: k * (wx - v.x - (w.y * r.z - w.z * r.y)),
            y: k * (wy - v.y - (w.z * r.x - w.x * r.z)) + (WATER * G * f.volume * lift * wet) / n,
            z: k * (wz - v.z - (w.x * r.y - w.y * r.x)),
          },
          { x, y, z }, true,
        )
      }
    })
    this.world.timestep = dt
    this.world.step()
    const at = this.floats[0].body.translation()
    const nose = rotate({ x: 0, y: 0, z: 1 }, this.floats[1].body.rotation())
    return { x: at.x, y: at.y, z: at.z, heading: Math.atan2(nose.x, nose.z) }
  }

  /** Where things are, for whoever draws them. */
  get rider(): { at: Vec3; rot: Rot } {
    return { at: this.floats[0].body.translation(), rot: this.floats[0].body.rotation() }
  }
  get board(): { at: Vec3; rot: Rot } {
    return { at: this.floats[1].body.translation(), rot: this.floats[1].body.rotation() }
  }

  private clear() {
    for (const f of this.floats) this.world.removeRigidBody(f.body)
    this.floats = []
  }

  dispose() {
    this.world.free()
  }
}

function rotate(p: Vec3, q: Rot): Vec3 {
  const cx = q.y * p.z - q.z * p.y + q.w * p.x
  const cy = q.z * p.x - q.x * p.z + q.w * p.y
  const cz = q.x * p.y - q.y * p.x + q.w * p.z
  return { x: p.x + 2 * (q.y * cz - q.z * cy), y: p.y + 2 * (q.z * cx - q.x * cz), z: p.z + 2 * (q.x * cy - q.y * cx) }
}
