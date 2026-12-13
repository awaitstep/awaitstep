/**
 * The still parts of the hero's scene: two layers of square stars, a slowly turning galaxy, the
 * moon, the planets ships launch from and the stations that are the workflows' steps. The
 * stations are drawn as three instanced meshes (hull, panels, beacons), whatever their number.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type Scene,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { CAMERA_Z, GALAXY, GATES, MOON, PLANETS, toScene, type Gate, type View } from './layout'
import type { Palette } from './palette'

export type World = ReturnType<typeof buildWorld>

export function buildWorld(scene: Scene, palette: Palette) {
  const { tone } = palette
  let view: View = { halfW: 7, halfH: 4 }

  // Stars: square points, as the old machines drew them, past the fog, turning very slowly.
  const stars = (
    [
      [1100, 0.09, -14, 0.75],
      [360, 0.14, -11, 0.95],
    ] as const
  ).map(([count, size, z, opacity]) => {
    const pos = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      pos.set(
        [(Math.random() - 0.5) * 50, (Math.random() - 0.5) * 28, z - Math.random() * 4],
        i * 3,
      )
    }
    const geo = new BufferGeometry().setAttribute('position', new BufferAttribute(pos, 3))
    const layer = new Points(
      geo,
      new PointsMaterial({ color: tone.star, size, transparent: true, opacity, fog: false }),
    )
    scene.add(layer)
    return layer
  })

  // The galaxy: a faint three-armed spiral far behind everything, warm at its core and violet at
  // its edge.
  const GALAXY_POINTS = 2600
  const galaxyPos = new Float32Array(GALAXY_POINTS * 3)
  const galaxyCol = new Float32Array(GALAXY_POINTS * 3)
  const core = palette.color('--tone-amber')
  const edge = palette.color('--tone-violet')
  const mixed = new Color()
  for (let i = 0; i < GALAXY_POINTS; i++) {
    const radius = Math.pow(Math.random(), 0.7) * 6
    const angle =
      (i % 3) * ((Math.PI * 2) / 3) + radius * 0.9 + (Math.random() - 0.5) * (0.9 - radius * 0.08)
    const scatter = (Math.random() - 0.5) * 0.5
    galaxyPos.set(
      [Math.cos(angle) * radius + scatter, Math.sin(angle) * radius + scatter, scatter * 0.4],
      i * 3,
    )
    mixed.copy(core).lerp(edge, radius / 6)
    galaxyCol.set([mixed.r, mixed.g, mixed.b], i * 3)
  }
  const galaxy = new Points(
    new BufferGeometry()
      .setAttribute('position', new BufferAttribute(galaxyPos, 3))
      .setAttribute('color', new BufferAttribute(galaxyCol, 3)),
    new PointsMaterial({
      size: 0.08,
      vertexColors: true,
      transparent: true,
      opacity: 0.38,
      fog: false,
      depthWrite: false,
    }),
  )
  const galaxyTilt = new Group()
  galaxyTilt.rotation.set(-1.05, 0.2, 0.4)
  galaxyTilt.add(galaxy)
  scene.add(galaxyTilt)

  // The moon: a cratered low-poly sphere lit by the key light, in a faint glow.
  const moonGeo = new IcosahedronGeometry(1, 2)
  const craters = moonGeo.getAttribute('position')
  const v = new Vector3()
  for (let i = 0; i < craters.count; i++) {
    v.fromBufferAttribute(craters, i)
    // Dents keyed to the vertex's direction, so the faces that share it stay joined.
    const dent = Math.sin(v.x * 7.1) * Math.sin(v.y * 6.3) * Math.sin(v.z * 5.7)
    v.multiplyScalar(1 - Math.max(0, dent) * 0.12)
    craters.setXYZ(i, v.x, v.y, v.z)
  }
  moonGeo.computeVertexNormals()
  const moon = new Group()
  moon.add(
    new Mesh(
      moonGeo,
      new MeshStandardMaterial({
        color: tone.star,
        emissive: tone.star,
        emissiveIntensity: 0.12,
        roughness: 1,
        flatShading: true,
        fog: false,
      }),
    ),
  )
  const glowArt = document.createElement('canvas')
  glowArt.width = glowArt.height = 128
  const art = glowArt.getContext('2d')
  if (art) {
    const glow = art.createRadialGradient(64, 64, 20, 64, 64, 64)
    glow.addColorStop(0, `color-mix(in oklab, ${palette.raw('--color-ink')} 22%, transparent)`)
    glow.addColorStop(1, 'transparent')
    art.fillStyle = glow
    art.fillRect(0, 0, 128, 128)
  }
  const glowTexture = new CanvasTexture(glowArt)
  glowTexture.colorSpace = SRGBColorSpace
  const halo = new Mesh(
    new PlaneGeometry(4, 4),
    new MeshBasicMaterial({ map: glowTexture, transparent: true, fog: false, depthWrite: false }),
  )
  halo.position.z = -1.2
  moon.add(halo)
  scene.add(moon)

  // The planets ships launch from.
  const planets = PLANETS.map((p) => {
    const color = palette.color(p.tone)
    const group = new Group()
    group.add(
      new Mesh(
        new IcosahedronGeometry(p.radius, 1),
        new MeshStandardMaterial({
          color: color.clone().multiplyScalar(0.7),
          emissive: color,
          emissiveIntensity: 0.08,
          roughness: 0.9,
          flatShading: true,
        }),
      ),
    )
    if (p.ring) {
      const ring = new Mesh(
        new TorusGeometry(p.radius * 1.6, 0.02, 3, 40),
        new MeshBasicMaterial({ color, transparent: true, opacity: 0.7 }),
      )
      ring.rotation.set(1.25, 0, 0.35)
      group.add(ring)
    }
    scene.add(group)
    return group
  })

  // The stations: a hub with a ring round it and two solar panels on an arm, and a beacon. The
  // panels and beacon say what the step is: blue for a step, amber for a wait, green for the
  // delivery station.
  const count = GATES.length
  const hull = new InstancedMesh(
    mergeGeometries([
      new CylinderGeometry(0.045, 0.045, 0.1, 8),
      new TorusGeometry(0.085, 0.012, 3, 16).rotateX(Math.PI / 2),
      new BoxGeometry(0.34, 0.012, 0.012),
    ]),
    new MeshStandardMaterial({
      color: tone.star,
      roughness: 0.6,
      metalness: 0.4,
      flatShading: true,
    }),
    count,
  )
  const panels = new InstancedMesh(
    mergeGeometries(
      [-1, 1].map((side) => new BoxGeometry(0.09, 0.06, 0.006).translate(side * 0.2, 0, 0)),
    ),
    new MeshBasicMaterial(),
    count,
  )
  const beacons = new InstancedMesh(
    new BoxGeometry(0.02, 0.02, 0.02).translate(0, 0.07, 0),
    new MeshBasicMaterial(),
    count,
  )
  const kindColor = (g: Gate) =>
    g.kind === 'wait' ? tone.timing : g.kind === 'dest' ? tone.ok : tone.step
  for (const g of GATES) {
    panels.setColorAt(g.index, kindColor(g))
    beacons.setColorAt(g.index, kindColor(g))
  }
  for (const m of [hull, panels, beacons]) {
    m.frustumCulled = false
    scene.add(m)
  }
  const spin = GATES.map(() => Math.random() * Math.PI)
  const tilt = GATES.map(() => (Math.random() - 0.5) * 0.4)
  const pulses = new Float32Array(count)
  const station = new Object3D()
  const lit = new Color()
  const white = new Color(1, 1, 1)

  function gatePos(index: number, out: Vector3) {
    return toScene(view, GATES[index].at, 0, out)
  }

  return {
    gatePos,

    /** A point just off a planet's surface, toward the camera's side, where a ship launches. */
    planetSurface(index: number, out: Vector3) {
      const p = PLANETS[index]
      toScene(view, p.at, p.depth, out)
      v.randomDirection()
        .setZ(Math.random() * 0.6)
        .normalize()
      return out.addScaledVector(v, p.radius * 1.1)
    },

    /** Lights a station's panels for a moment, when a ship docks. */
    pulse(index: number) {
      pulses[index] = 1
    },

    layout(next: View) {
      view = next
      planets.forEach((m, i) => toScene(view, PLANETS[i].at, PLANETS[i].depth, m.position))
      toScene(view, MOON.at, MOON.depth, moon.position)
      moon.scale.setScalar(view.halfH * ((CAMERA_Z - MOON.depth) / CAMERA_Z) * MOON.size)
      toScene(view, GALAXY.at, GALAXY.depth, galaxyTilt.position)
    },

    update(dt: number, clock: number) {
      galaxy.rotation.z += dt * 0.02
      stars[0].rotation.z += dt * 0.002
      stars[1].rotation.z += dt * 0.004
      for (const p of planets) p.children[0].rotation.y += dt * 0.12
      for (const g of GATES) {
        const i = g.index
        spin[i] += dt * 0.35
        pulses[i] = Math.max(0, pulses[i] - dt * 1.8)
        gatePos(i, station.position)
        station.rotation.set(0.25, spin[i], tilt[i])
        station.scale.setScalar(g.kind === 'dest' ? 1.2 : 1)
        station.updateMatrix()
        hull.setMatrixAt(i, station.matrix)
        panels.setMatrixAt(i, station.matrix)
        panels.setColorAt(i, lit.copy(kindColor(g)).lerp(white, pulses[i] * 0.6))
        // The beacon blinks, and stays lit while a ship docks.
        if (pulses[i] === 0 && Math.sin(clock * 4 + i * 2.3) < 0.2) {
          station.scale.setScalar(0)
          station.updateMatrix()
        }
        beacons.setMatrixAt(i, station.matrix)
      }
      hull.instanceMatrix.needsUpdate = true
      panels.instanceMatrix.needsUpdate = true
      beacons.instanceMatrix.needsUpdate = true
      if (panels.instanceColor) panels.instanceColor.needsUpdate = true
    },
  }
}
