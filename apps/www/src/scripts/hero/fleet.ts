/**
 * The ships: runs flying their workflows. A fixed pool of ships, each launching from a planet,
 * sweeping in to a workflow's station and flying the line to its delivery station. Most deliver;
 * some fail at a step, burst into debris and retry on their own; a few are lost, tumbling, until
 * retried (`retry`).
 *
 * Every part of every ship is one instanced mesh (hull, trim, glass, flames, retry ring, warp-in
 * ring), and the trails and dashed guides are one line buffer each, so the draw count stays the
 * same however many ships fly and a frame allocates nothing.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  InstancedMesh,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  QuadraticBezierCurve3,
  Quaternion,
  TorusGeometry,
  Vector3,
  type Ray,
  type Scene,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { ENTRIES, PLANETS, WORKFLOWS, type Gate } from './layout'
import type { Palette } from './palette'
import type { World } from './world'

type Fate = 'ok' | 'retry' | 'lost'
type State = 'idle' | 'warp' | 'fly' | 'work' | 'down' | 'retry' | 'lost' | 'done'

const MAX_SHIPS = 54
const SPEED = 2.6
const WORK_S = 0.45
const DOWN_S = 0.5
const RETRY_S = 1.3
const LOST_S = 8
const WARP_S = 0.35
const DONE_S = 0.4
const SHIP_SCALE = 0.36
const TRAIL = 16
const GUIDE = 40
const DEBRIS = 160
const FAR = -999
const HIDDEN = new Matrix4().makeScale(0, 0, 0)

interface Ship {
  state: State
  line: Gate[]
  stop: number
  failAt: number
  fate: Fate
  attempt: number
  curve: QuadraticBezierCurve3
  length: number
  t: number
  timer: number
  pos: Vector3
  quat: Quaternion
  spin: Vector3
  /** Where it warped in. */
  from: Vector3
  /** The last points of flight, a ring buffer of `trailCount` points ending before `trailHead`. */
  trail: Float32Array
  trailHead: number
  trailCount: number
}

function pickFate(): Fate {
  const r = Math.random()
  return r < 0.66 ? 'ok' : r < 0.87 ? 'retry' : 'lost'
}

export function buildFleet(scene: Scene, palette: Palette, world: World) {
  const { tone } = palette

  // The fighter, its parts merged by material. Its nose points down +z, so lookAt aims it.
  const hullGeo = mergeGeometries([
    new BoxGeometry(0.13, 0.08, 0.4),
    new ConeGeometry(0.075, 0.2, 4)
      .rotateX(Math.PI / 2)
      .rotateZ(Math.PI / 4)
      .translate(0, 0, 0.3),
    ...[-1, 1].flatMap((side) => [
      new BoxGeometry(0.26, 0.02, 0.15).rotateY(side * -0.45).translate(side * 0.18, -0.01, -0.06),
      new BoxGeometry(0.02, 0.1, 0.1).translate(side * 0.3, 0.04, -0.14),
      new CylinderGeometry(0.038, 0.045, 0.16, 6)
        .rotateX(Math.PI / 2)
        .translate(side * 0.075, -0.01, -0.2),
    ]),
  ])
  const trimGeo = mergeGeometries(
    [-1, 1].map((side) =>
      new BoxGeometry(0.2, 0.024, 0.03).rotateY(side * -0.45).translate(side * 0.19, 0.004, -0.04),
    ),
  )
  const glassGeo = new BoxGeometry(0.07, 0.05, 0.13).translate(0, 0.06, 0.06)
  // The flames have their base at z = 0, so stretching them along z lengthens them from the engine.
  const flameGeo = mergeGeometries(
    [-1, 1].map((side) =>
      new ConeGeometry(0.035, 0.16, 6).rotateX(-Math.PI / 2).translate(side * 0.075, 0, -0.08),
    ),
  )

  const hull = new InstancedMesh(
    hullGeo,
    new MeshStandardMaterial({ roughness: 0.55, metalness: 0.35, flatShading: true }),
    MAX_SHIPS,
  )
  const trim = new InstancedMesh(trimGeo, new MeshBasicMaterial(), MAX_SHIPS)
  const glass = new InstancedMesh(
    glassGeo,
    new MeshStandardMaterial({
      color: tone.cockpit,
      emissive: tone.cockpit,
      emissiveIntensity: 0.3,
      roughness: 0.2,
      flatShading: true,
    }),
    MAX_SHIPS,
  )
  const flames = new InstancedMesh(flameGeo, new MeshBasicMaterial({ color: tone.warn }), MAX_SHIPS)
  // State indicators, kept small: the retry ring around a ship, the warp-in flash.
  const rings = new InstancedMesh(
    new TorusGeometry(0.5, 0.06, 3, 20, Math.PI * 1.4),
    new MeshBasicMaterial({ color: tone.warn }),
    MAX_SHIPS,
  )
  const warps = new InstancedMesh(
    new TorusGeometry(0.05, 0.008, 3, 20),
    new MeshBasicMaterial(),
    MAX_SHIPS,
  )
  const debris = new InstancedMesh(
    new BoxGeometry(0.03, 0.03, 0.03),
    new MeshBasicMaterial({ color: tone.warn }),
    DEBRIS,
  )
  const meshes = [hull, trim, glass, flames, rings, warps, debris]
  for (const m of meshes) {
    m.frustumCulled = false
    m.instanceMatrix.setUsage(DynamicDrawUsage)
    for (let i = 0; i < m.count; i++) m.setMatrixAt(i, HIDDEN)
    scene.add(m)
  }
  for (let i = 0; i < MAX_SHIPS; i++) {
    hull.setColorAt(i, tone.hull)
    trim.setColorAt(i, tone.ship)
    warps.setColorAt(i, tone.ship)
  }

  // Engine trails: one line buffer, a slot of TRAIL - 1 segments per ship, fading to the page.
  const SEG = TRAIL - 1
  const trailPos = new Float32Array(MAX_SHIPS * SEG * 6).fill(FAR)
  const trailCol = new Float32Array(MAX_SHIPS * SEG * 6)
  const fade = Array.from({ length: SEG + 1 }, (_, j) =>
    tone.paper.clone().lerp(tone.ship, (j / SEG) * 0.9),
  )
  const trailGeo = new BufferGeometry()
  trailGeo.setAttribute('position', new BufferAttribute(trailPos, 3).setUsage(DynamicDrawUsage))
  trailGeo.setAttribute('color', new BufferAttribute(trailCol, 3).setUsage(DynamicDrawUsage))
  const trails = new LineSegments(trailGeo, new LineBasicMaterial({ vertexColors: true }))

  // The dashed line ahead of each ship to its next station: one buffer, GUIDE segments a ship.
  const guidePos = new Float32Array(MAX_SHIPS * GUIDE * 6).fill(FAR)
  const guideDist = new Float32Array(MAX_SHIPS * GUIDE * 2)
  const guideGeo = new BufferGeometry()
  guideGeo.setAttribute('position', new BufferAttribute(guidePos, 3).setUsage(DynamicDrawUsage))
  guideGeo.setAttribute(
    'lineDistance',
    new BufferAttribute(guideDist, 1).setUsage(DynamicDrawUsage),
  )
  const guides = new LineSegments(
    guideGeo,
    new LineDashedMaterial({
      color: tone.muted,
      dashSize: 0.08,
      gapSize: 0.14,
      transparent: true,
      opacity: 0.22,
    }),
  )
  for (const line of [trails, guides]) {
    line.frustumCulled = false
    scene.add(line)
  }

  const ships: Ship[] = Array.from({ length: MAX_SHIPS }, () => ({
    state: 'idle',
    line: WORKFLOWS[0],
    stop: 0,
    failAt: 0,
    fate: 'ok',
    attempt: 1,
    curve: new QuadraticBezierCurve3(new Vector3(), new Vector3(), new Vector3()),
    length: 1,
    t: 0,
    timer: 0,
    pos: new Vector3(),
    quat: new Quaternion(),
    spin: new Vector3(),
    from: new Vector3(),
    trail: new Float32Array(TRAIL * 3),
    trailHead: 0,
    trailCount: 0,
  }))
  const debrisLife = new Float32Array(DEBRIS)
  const debrisPos = Array.from({ length: DEBRIS }, () => new Vector3())
  const debrisVel = Array.from({ length: DEBRIS }, () => new Vector3())
  let debrisNext = 0

  // Scratch objects, reused every frame.
  const aim = new Object3D()
  const ahead = new Vector3()
  const side = new Vector3()
  const point = new Vector3()
  const size = new Vector3()
  const shipMatrix = new Matrix4()
  const partMatrix = new Matrix4()
  const flameOffset = new Matrix4()
  const ringTurn = new Quaternion()
  const zAxis = new Vector3(0, 0, 1)
  const hullTint = new Color()
  const warpTint = new Color()
  let guidesDirty = false

  function writeGuide(slot: number, ship: Ship | null) {
    const base = slot * GUIDE * 6
    if (!ship) {
      guidePos.fill(FAR, base, base + GUIDE * 6)
    } else {
      let dist = 0
      ship.curve.getPoint(0, ahead)
      for (let j = 0; j < GUIDE; j++) {
        ship.curve.getPoint((j + 1) / GUIDE, point)
        const step = ahead.distanceTo(point)
        guidePos.set([ahead.x, ahead.y, ahead.z, point.x, point.y, point.z], base + j * 6)
        guideDist[slot * GUIDE * 2 + j * 2] = dist
        dist += step
        guideDist[slot * GUIDE * 2 + j * 2 + 1] = dist
        ahead.copy(point)
      }
    }
    guidesDirty = true
  }

  /** Sets the ship's next leg: the way in sweeps wide, legs along the line stay close to it. */
  function legTo(slot: number, ship: Ship, bow: number) {
    const c = ship.curve
    c.v0.copy(ship.pos)
    world.gatePos(ship.line[ship.stop].index, c.v2)
    c.v1.copy(c.v0).lerp(c.v2, 0.5)
    side.set(-(c.v2.y - c.v0.y), c.v2.x - c.v0.x, 0).normalize()
    c.v1.addScaledVector(side, (Math.random() - 0.5) * bow)
    c.v1.z += bow * (0.3 + Math.random() * 0.4)
    c.updateArcLengths()
    ship.length = c.getLength()
    ship.t = 0
    writeGuide(slot, ship)
  }

  function face(ship: Ship, target: Vector3) {
    aim.position.copy(ship.pos)
    aim.quaternion.copy(ship.quat)
    if (target.distanceToSquared(ship.pos) > 1e-8) aim.lookAt(target)
  }

  function spawn() {
    const slot = ships.findIndex((s) => s.state === 'idle')
    if (slot < 0) return
    const ship = ships[slot]
    world.planetSurface(Math.floor(Math.random() * PLANETS.length), ship.pos)
    ship.from.copy(ship.pos)
    ship.line = WORKFLOWS[Math.floor(Math.random() * WORKFLOWS.length)]
    ship.stop = Math.floor(Math.random() * ENTRIES)
    ship.failAt = ship.stop + Math.floor(Math.random() * (ship.line.length - 1 - ship.stop))
    ship.fate = pickFate()
    ship.attempt = 1
    ship.trailCount = 0
    ship.spin.set(Math.random(), Math.random(), Math.random()).multiplyScalar(2)
    ship.state = 'warp'
    ship.timer = WARP_S
    legTo(slot, ship, 2.2)
    ship.curve.getPoint(0.02, ahead)
    face(ship, ahead)
    ship.quat.copy(aim.quaternion)
  }

  function nextLeg(slot: number, ship: Ship) {
    ship.stop++
    ship.state = 'fly'
    legTo(slot, ship, 0.5)
  }

  function retire(slot: number, ship: Ship) {
    ship.state = 'idle'
    for (const m of [hull, trim, glass, flames, rings, warps]) m.setMatrixAt(slot, HIDDEN)
    trailPos.fill(FAR, slot * SEG * 6, (slot + 1) * SEG * 6)
    writeGuide(slot, null)
  }

  function burst(at: Vector3) {
    for (let i = 0; i < 10; i++) {
      const d = debrisNext++ % DEBRIS
      debrisPos[d].copy(at)
      debrisVel[d].randomDirection().multiplyScalar(0.5 + Math.random())
      debrisLife[d] = 1
    }
  }

  /** Moves one ship on by `dt` through its states; false once it has left the scene. */
  function step(slot: number, ship: Ship, dt: number): boolean {
    ship.timer -= dt
    switch (ship.state) {
      case 'warp':
        if (ship.timer <= 0) ship.state = 'fly'
        break
      case 'fly': {
        ship.t = Math.min(1, ship.t + (dt * SPEED) / ship.length)
        ship.curve.getPoint(ship.t, ship.pos)
        ship.curve.getPoint(Math.min(1, ship.t + 0.02), ahead)
        face(ship, ahead)
        // Bank into the turn.
        aim.rotateZ(Math.sin(ship.t * Math.PI) * 0.5)
        ship.quat.copy(aim.quaternion)
        if (ship.t >= 1) {
          const here = ship.line[ship.stop]
          world.pulse(here.index)
          writeGuide(slot, null)
          if (here.kind === 'dest') {
            ship.state = 'done'
            ship.timer = DONE_S
          } else {
            ship.state = 'work'
            ship.timer = WORK_S
          }
        }
        break
      }
      case 'work':
        aim.quaternion.copy(ship.quat)
        aim.rotateZ(dt * 7)
        ship.quat.copy(aim.quaternion)
        if (ship.timer <= 0) {
          if (ship.fate !== 'ok' && ship.attempt === 1 && ship.stop === ship.failAt) {
            ship.state = 'down'
            ship.timer = DOWN_S
            burst(ship.pos)
          } else nextLeg(slot, ship)
        }
        break
      case 'down':
        if (ship.timer <= 0) {
          if (ship.fate === 'retry') retry(slot)
          else {
            ship.state = 'lost'
            ship.timer = LOST_S
          }
        }
        break
      case 'retry':
        if (ship.timer <= 0) {
          ship.attempt = 2
          nextLeg(slot, ship)
        }
        break
      case 'lost':
        aim.quaternion.copy(ship.quat)
        aim.rotateX(ship.spin.x * dt)
        aim.rotateY(ship.spin.y * dt)
        ship.quat.copy(aim.quaternion)
        ship.pos.addScaledVector(ship.spin, dt * 0.05)
        if (ship.timer <= 0) retire(slot, ship)
        break
      case 'done':
        if (ship.timer <= 0) retire(slot, ship)
        break
    }
    return ship.state !== 'idle'
  }

  /** Writes one ship's instances: its body, flames, rings, colours and trail. */
  function draw(slot: number, ship: Ship, clock: number) {
    let scale = SHIP_SCALE
    if (ship.state === 'warp') {
      const k = 1 - ship.timer / WARP_S
      scale *= Math.max(0.01, k)
      partMatrix.compose(ship.from, ringTurn.identity(), size.setScalar(1 + k * 5))
      warps.setMatrixAt(slot, partMatrix)
      warps.setColorAt(slot, warpTint.copy(tone.ship).lerp(tone.paper, k))
    } else warps.setMatrixAt(slot, HIDDEN)
    if (ship.state === 'lost') scale *= Math.min(1, ship.timer / 0.6)
    if (ship.state === 'done') scale *= Math.max(0, ship.timer / DONE_S)

    shipMatrix.compose(ship.pos, ship.quat, size.setScalar(Math.max(0.001, scale)))
    hull.setMatrixAt(slot, shipMatrix)
    trim.setMatrixAt(slot, shipMatrix)
    glass.setMatrixAt(slot, shipMatrix)
    const flame = ship.state === 'fly' ? 0.7 + Math.random() * 0.6 : 0.2
    flameOffset.makeScale(1, 1, flame).setPosition(0, -0.01, -0.26)
    flames.setMatrixAt(slot, partMatrix.multiplyMatrices(shipMatrix, flameOffset))
    if (ship.state === 'retry') {
      ringTurn.setFromAxisAngle(zAxis, clock * 6)
      rings.setMatrixAt(slot, partMatrix.compose(ship.pos, ringTurn, size.setScalar(SHIP_SCALE)))
    } else rings.setMatrixAt(slot, HIDDEN)

    const tint =
      ship.state === 'down' || ship.state === 'lost'
        ? tone.fail
        : ship.state === 'retry'
          ? tone.warn
          : ship.state === 'done'
            ? tone.ok
            : null
    const amount = ship.state === 'lost' ? 0.3 + 0.6 * Math.abs(Math.sin(clock * 5)) : 0.55
    hull.setColorAt(slot, tint ? hullTint.copy(tone.hull).lerp(tint, amount) : tone.hull)
    trim.setColorAt(slot, tint ?? tone.ship)

    // The trail: add a point while flying, drop the oldest while stopped.
    if (ship.state === 'fly') {
      ship.trail.set([ship.pos.x, ship.pos.y, ship.pos.z], ship.trailHead * 3)
      ship.trailHead = (ship.trailHead + 1) % TRAIL
      ship.trailCount = Math.min(TRAIL, ship.trailCount + 1)
    } else if (ship.trailCount > 0) ship.trailCount--
    const base = slot * SEG * 6
    const start = ship.trailHead - ship.trailCount + TRAIL
    for (let j = 0; j < SEG; j++) {
      const o = base + j * 6
      if (j >= ship.trailCount - 1) {
        trailPos.fill(FAR, o, o + 6)
        continue
      }
      const a = ((start + j) % TRAIL) * 3
      const b = ((start + j + 1) % TRAIL) * 3
      trailPos.set([ship.trail[a], ship.trail[a + 1], ship.trail[a + 2]], o)
      trailPos.set([ship.trail[b], ship.trail[b + 1], ship.trail[b + 2]], o + 3)
      const age = SEG - (ship.trailCount - 1) + j
      fade[age].toArray(trailCol, o)
      fade[Math.min(SEG, age + 1)].toArray(trailCol, o + 3)
    }
  }

  let spawnIn = 0

  /** Puts a lost ship back on its way: it retries the step it failed. */
  function retry(slot: number) {
    const ship = ships[slot]
    ship.state = 'retry'
    ship.timer = RETRY_S
    ship.fate = 'retry'
  }

  return {
    retry,

    /** The lost ship nearest the ray, if one is near enough to have been clicked. */
    lostAt(ray: Ray) {
      let best = -1
      let bestDistance = 0.4
      ships.forEach((s, i) => {
        if (s.state !== 'lost') return
        const d = ray.distanceToPoint(s.pos)
        if (d < bestDistance) {
          best = i
          bestDistance = d
        }
      })
      return best
    },

    update(dt: number, clock: number) {
      spawnIn -= dt
      if (spawnIn <= 0) {
        spawn()
        spawnIn = 0.08 + Math.random() * 0.16
      }
      ships.forEach((ship, slot) => {
        if (ship.state === 'idle') return
        if (step(slot, ship, dt)) draw(slot, ship, clock)
      })
      for (let i = 0; i < DEBRIS; i++) {
        if (debrisLife[i] <= 0) continue
        debrisLife[i] -= dt * 1.3
        debrisPos[i].addScaledVector(debrisVel[i], dt)
        debrisVel[i].multiplyScalar(0.95)
        if (debrisLife[i] <= 0) debris.setMatrixAt(i, HIDDEN)
        else {
          aim.position.copy(debrisPos[i])
          aim.rotation.set(debrisLife[i] * 6, debrisLife[i] * 4, 0)
          aim.scale.setScalar(debrisLife[i])
          aim.updateMatrix()
          debris.setMatrixAt(i, aim.matrix)
          aim.scale.setScalar(1)
        }
      }
      for (const m of meshes) m.instanceMatrix.needsUpdate = true
      for (const m of [hull, trim, warps]) if (m.instanceColor) m.instanceColor.needsUpdate = true
      trailGeo.attributes.position.needsUpdate = true
      trailGeo.attributes.color.needsUpdate = true
      if (guidesDirty) {
        guideGeo.attributes.position.needsUpdate = true
        guideGeo.attributes.lineDistance.needsUpdate = true
        guidesDirty = false
      }
    },
  }
}
