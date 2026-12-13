/**
 * Plays the hero's scene on its canvas: sets up the renderer, camera and lights, the world (stars,
 * galaxy, moon, planets, stations) and the fleet, the stations' labels, the ship pointer and the
 * click that retries a lost ship, and runs the loop while the hero is on screen and this is the
 * window of the site in use (see `rivals`).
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
/**
 * The scene plays at about 30 frames a second, like the arcade screens it is drawn after: every
 * second frame of a 60 Hz screen, every fourth of a 120 Hz one.
 */
const FRAME_MS = 1000 / 30
/** How fast the camera closes on the pointer: at 2.45 it covers nine tenths of the gap in a second. */
const CAMERA_PACE = 2.45

/** How many other windows of the site are kept track of; more than anyone opens. */
const MAX_RIVALS = 32

/** What a window tells the site's other windows about its scene. */
interface Note {
  id: string
  /** Whether its hero is on screen in a visible tab. */
  showing: boolean
  /** When the window was last used, ms since the epoch; 0 if never. */
  usedAt: number
  /** Set by a window that has just opened, to hear back from the others. */
  hello?: boolean
}

function isNote(value: unknown): value is Note {
  const note = value as Partial<Note> | null
  return (
    typeof note?.id === 'string' &&
    typeof note.showing === 'boolean' &&
    typeof note.usedAt === 'number' &&
    !Number.isNaN(note.usedAt)
  )
}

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
  // The loop's state: whether it runs, and whether the scene has been drawn at all.
  let playing = false
  let live = false
  let onScreen = false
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
    // Resizing clears the canvas, and a paused scene would stay blank.
    if (live && !playing) draw(0)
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

  function draw(dt: number) {
    clock += dt
    world.update(dt, clock)
    fleet.update(dt, clock)
    const ease = 1 - Math.exp(-dt * CAMERA_PACE)
    camera.position.x += (pointer.x * 1.2 - camera.position.x) * ease
    camera.position.y += (-pointer.y * 0.7 - camera.position.y) * ease
    camera.lookAt(0, 0, 0)
    renderer.render(scene, camera)
    placeLabels()
  }

  let handle = 0
  let last = 0
  let clock = 0
  const frame = (now: number) => {
    if (!playing) {
      handle = 0
      return
    }
    handle = requestAnimationFrame(frame)
    // A screen's frames come a little early or late: 3 ms of slack keeps every second one at 60 Hz.
    if (now - last < FRAME_MS - 3) return
    const dt = Math.min(0.05, (now - last) / 1000)
    last = now
    draw(dt)
  }

  // Only one window of the site plays the scene at a time: of those showing it, the one used last.
  // The others keep the frame they had. Two windows playing it side by side cost twice the drawing
  // for one pair of eyes. Each window tells the others when it shows the scene and when it was
  // last used (focused, switched to, or the pointer came onto its page), and every window works
  // out the same winner from that, so one always plays while any shows it.
  // Not crypto.randomUUID: that needs a secure page, and a dev server on the local network is not one.
  const me = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  let usedAt = document.hasFocus() ? Date.now() : 0
  /** The other windows showing the scene, and when each was last used. */
  const rivals = new Map<string, number>()
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel('awaitstep-hero-scene') : null
  const showing = () => onScreen && document.visibilityState === 'visible'
  function outranked() {
    for (const [id, at] of rivals) if (at > usedAt || (at === usedAt && id > me)) return true
    return false
  }
  function sync() {
    playing = showing() && !outranked()
    if (!playing || handle) return
    last = performance.now()
    handle = requestAnimationFrame(frame)
  }
  function tell(hello = false) {
    const note: Note = { id: me, showing: showing(), usedAt, hello }
    channel?.postMessage(note)
    sync()
  }
  function use() {
    usedAt = Date.now()
    tell()
  }
  channel?.addEventListener('message', (event) => {
    const note: unknown = event.data
    if (!isNote(note) || note.id === me) return
    // A time in the future would outrank this window for good, so it counts as now; and the list
    // stays short whatever is sent.
    if (!note.showing) rivals.delete(note.id)
    else if (rivals.has(note.id) || rivals.size < MAX_RIVALS)
      rivals.set(note.id, Math.min(note.usedAt, Date.now()))
    // An answer to a hello is never a hello, so two windows cannot keep answering each other.
    if (note.hello) channel.postMessage({ id: me, showing: showing(), usedAt } satisfies Note)
    sync()
  })
  window.addEventListener('focus', use)
  document.documentElement.addEventListener('pointerenter', use)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') use()
    else tell()
  })
  // A window that closes or navigates away leaves the scene to the others.
  window.addEventListener('pagehide', () => {
    channel?.postMessage({ id: me, showing: false, usedAt } satisfies Note)
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) tell(true)
  })

  // One frame straight away, so a window that never plays the scene still shows it.
  draw(0)
  live = true
  let greeted = false
  new IntersectionObserver((entries) => {
    onScreen = Boolean(entries.at(-1)?.isIntersecting)
    // The nav drops its frosted ground while the scene is under it (see home.css).
    document.documentElement.classList.toggle('scene-on-screen', onScreen)
    tell(!greeted)
    greeted = true
  }).observe(canvas)
}
