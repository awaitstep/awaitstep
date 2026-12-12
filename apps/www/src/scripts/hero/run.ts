/**
 * Plays the hero's scene on its canvas: sets up the renderer, camera and lights, the world (stars,
 * galaxy, moon, planets, stations) and the fleet, the stations' labels, the ship pointer and the
 * click that retries a lost ship, and runs the loop while the hero is on screen.
 */
import {
  AmbientLight,
  DirectionalLight,
  Fog,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { shipCursor } from './cursor'
import { buildFleet } from './fleet'
import { CAMERA_Z, FOV, GATES, type View } from './layout'
import { readPalette } from './palette'
import { buildWorld } from './world'

/** The scene is drawn at 1/PIXEL of the screen's size and scaled up without smoothing. */
const PIXEL = 2

export function run(root: HTMLElement, canvas: HTMLCanvasElement) {
  const palette = readPalette(root)
  const { tone } = palette

  const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: true })
  renderer.setPixelRatio(1)
  const scene = new Scene()
  scene.fog = new Fog(tone.paper, 13, 24)
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 100)
  camera.position.set(0, 0, CAMERA_Z)
  scene.add(new AmbientLight(0xffffff, 0.6))
  const key = new DirectionalLight(0xffffff, 2.4)
  key.position.set(-4, 6, 8)
  const rim = new DirectionalLight(tone.ship, 1.6)
  rim.position.set(6, -3, -6)
  scene.add(key, rim)

  const world = buildWorld(scene, palette)
  const fleet = buildFleet(scene, palette, world)

  // Labels: small DOM tags beside their station, moved only when the camera moves.
  const labelLayer = root.querySelector<HTMLElement>('[data-scene-labels]')
  const labels = GATES.map((g) => {
    const el = document.createElement('span')
    el.className = 'hero__label'
    el.textContent = g.label
    labelLayer?.append(el)
    return el
  })
  const spot = new Vector3()
  const size = { width: 1, height: 1 }
  const placed = new Vector3(Infinity, 0, 0)
  function placeLabels() {
    if (placed.distanceToSquared(camera.position) < 1e-8) return
    placed.copy(camera.position)
    for (const g of GATES) {
      world.gatePos(g.index, spot)
      spot.y += (g.above ? 1 : -1) * (g.kind === 'dest' ? 0.24 : 0.2)
      spot.project(camera)
      const x = (spot.x * 0.5 + 0.5) * size.width
      const y = (-spot.y * 0.5 + 0.5) * size.height
      labels[g.index].style.transform =
        `translate(${x}px, ${y}px) translate(-50%, ${g.above ? '-100%' : '0'})`
    }
  }

  function resize() {
    const rect = canvas.getBoundingClientRect()
    size.width = rect.width
    size.height = rect.height
    renderer.setSize(
      Math.max(1, Math.round(rect.width / PIXEL)),
      Math.max(1, Math.round(rect.height / PIXEL)),
      false,
    )
    camera.aspect = rect.width / Math.max(1, rect.height)
    camera.updateProjectionMatrix()
    const halfH = Math.tan(((FOV / 2) * Math.PI) / 180) * CAMERA_Z
    const view: View = { halfW: halfH * camera.aspect, halfH }
    world.layout(view)
    placed.set(Infinity, 0, 0)
  }
  resize()
  new ResizeObserver(resize).observe(canvas)

  // The camera drifts with the pointer, a little, for depth.
  const pointer = { x: 0, y: 0 }
  const hero = root.closest<HTMLElement>('.hero') ?? document.body
  hero.addEventListener('pointermove', (event) => {
    pointer.x = event.clientX / window.innerWidth - 0.5
    pointer.y = event.clientY / window.innerHeight - 0.5
  })
  hero.style.cursor = shipCursor(palette.raw)

  // Clicking a lost ship retries it.
  const raycaster = new Raycaster()
  const ndc = new Vector2()
  function lostAt(event: MouseEvent) {
    const rect = canvas.getBoundingClientRect()
    ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    )
    raycaster.setFromCamera(ndc, camera)
    return fleet.lostAt(raycaster.ray)
  }
  canvas.addEventListener('click', (event) => {
    const slot = lostAt(event)
    if (slot >= 0) fleet.retry(slot)
  })
  canvas.addEventListener('pointermove', (event) => {
    canvas.style.cursor = lostAt(event) >= 0 ? 'pointer' : ''
  })
  root.classList.add('is-live')

  let running = false
  let last = 0
  let clock = 0
  const frame = (now: number) => {
    if (!running) return
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    clock += dt
    world.update(dt, clock)
    fleet.update(dt, clock)
    camera.position.x += (pointer.x * 1.2 - camera.position.x) * 0.04
    camera.position.y += (-pointer.y * 0.7 - camera.position.y) * 0.04
    camera.lookAt(0, 0, 0)
    renderer.render(scene, camera)
    placeLabels()
    requestAnimationFrame(frame)
  }
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !running) {
      running = true
      last = performance.now()
      requestAnimationFrame(frame)
    } else if (!entry.isIntersecting) running = false
  }).observe(canvas)
}
