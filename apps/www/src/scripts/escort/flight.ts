import { CAN_FLY, STILL } from '../escort'

/**
 * The escort's flight. It follows the mouse on a soft spring, falls behind while the page scrolls
 * and catches up when it stops, faces the way it flies, and loops around the pointer on its own
 * while the mouse rests. Scroll back to the hero and it flies home.
 *
 * The physics steps at a fixed 60 a second whatever the screen's refresh rate, so it flies the
 * same on a 120 Hz screen. Each frame writes one transform and nothing reads layout; the loop
 * stops while it is home, and requestAnimationFrame pauses it in a background tab.
 */

// A fighter facing right, one character per pixel: trim, hull, cockpit and the engine's flame.
const SPRITE = [
  '..tt.......',
  '..hhh......',
  '.hhhhh.....',
  'fhhhhhhcc..',
  'fhhhhhhhhhh',
  'fhhhhhhcc..',
  '.hhhhh.....',
  '..hhh......',
  '..tt.......',
]
// Each escort flies in one of the scene's colours, picked at random.
const TRIMS = ['--color-accent', '--tone-blue', '--ok', '--tone-step', '--tone-timing']

/** Where it sits beside the pointer, in px: right of it and a little below, clear of the cursor. */
const BESIDE = { x: 64, y: 44 }
/** How long the mouse rests before the escort flies on its own. */
const IDLE_MS = 1500
/** The size and pace of the figure eight it flies while the mouse rests. */
const LOOP = { x: 170, y: 80, pace: 0.9 }
/** How near the window's edges it may fly, in px. */
const EDGE = 30
const STEP_MS = 1000 / 60
const STEP_S = 1 / 60

/** One path for one part, a rectangle per run of pixels in a row. */
function pixels(part: string): string {
  let d = ''
  SPRITE.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] !== part) continue
      let end = x
      while (row[end + 1] === part) end++
      d += `M${x} ${y}h${end - x + 1}v1h-${end - x + 1}z`
      x = end
    }
  })
  return d
}

function build(): HTMLElement {
  const trim = TRIMS[Math.floor(Math.random() * TRIMS.length)]
  const trail = Array.from({ length: 6 }, (_, i) => {
    const w = i < 2 ? 2 : 1
    return `M${-3 - i * 3} 4h${w}v1h-${w}z`
  }).join('')
  const el = document.createElement('div')
  el.className = 'escort'
  el.setAttribute('aria-hidden', 'true')
  // The view box is centred on the fighter, so it turns about itself and not its trail.
  el.innerHTML = `<svg viewBox="-20 0 51 9" shape-rendering="crispEdges"><path class="escort__trail" d="${trail}"/><path class="escort__flame" d="${pixels('f')}"/><path class="escort__hull" d="${pixels('h')}"/><path style="fill:var(${trim})" d="${pixels('t')}"/><path class="escort__glass" d="${pixels('c')}"/></svg>`
  return el
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function fly(hero: HTMLElement) {
  let el: HTMLElement | null = null
  let trail: SVGPathElement | null = null

  const view = { w: window.innerWidth, h: window.innerHeight }
  window.addEventListener(
    'resize',
    () => {
      view.w = window.innerWidth
      view.h = window.innerHeight
    },
    { passive: true },
  )
  const pointer = { x: view.w * 0.7, y: view.h * 0.4 }
  let lastMove = performance.now()
  window.addEventListener(
    'pointermove',
    (event) => {
      pointer.x = event.clientX
      pointer.y = event.clientY
      lastMove = event.timeStamp
    },
    { passive: true },
  )

  let mode: 'home' | 'escorting' | 'returning' = 'home'
  let frame = 0
  let lastTime = 0
  let pending = 0 // time not yet stepped, ms
  let lastScroll = window.scrollY
  let speed = 0 // the page's scroll speed, px a step, smoothed; positive going down
  let x = 0
  let y = -80
  let vx = 0
  let vy = 0
  let angle = 90 // degrees: 0 faces right, 90 down the page
  let t = Math.random() * 100
  let roam = 0 // 0 beside the pointer, 1 flying its own loop around it
  let wander = 0 // how far along that loop it is
  let trailShown = -1

  const step = (now: number, scrolled: number) => {
    t += STEP_S
    speed = speed * 0.85 + scrolled * 0.15

    // Beside the pointer, falling behind the way the page moves, bobbing while it waits. When the
    // mouse rests a while it flies a lazy figure eight around it, and comes back when it moves.
    const idle = mode === 'escorting' && now - lastMove > IDLE_MS && Math.abs(speed) < 0.5
    roam += ((idle ? 1 : 0) - roam) * (idle ? 0.02 : 0.12)
    wander = roam > 0.01 ? wander + STEP_S : 0
    const lag = clamp(speed * 10, -220, 220)
    const loopX = Math.sin(wander * LOOP.pace) * LOOP.x * roam
    const loopY = Math.sin(wander * LOOP.pace * 2) * LOOP.y * roam
    const targetX = clamp(pointer.x + BESIDE.x + loopX + Math.sin(t * 0.8) * 6, EDGE, view.w - EDGE)
    const targetY =
      mode === 'returning'
        ? -120
        : clamp(pointer.y + BESIDE.y + loopY + Math.sin(t * 1.6) * 5, EDGE, view.h - EDGE) - lag

    // A soft spring, so it overshoots a little like something flying.
    vx = (vx + (targetX - x) * 0.05) * 0.8
    vy = (vy + (targetY - y) * 0.05) * 0.8
    x += vx
    y += vy

    // It faces the way it flies; at rest it keeps its heading and rocks a little.
    if (Math.hypot(vx, vy) > 0.8) {
      const want = (Math.atan2(vy, vx) * 180) / Math.PI
      angle += (((want - angle + 540) % 360) - 180) * 0.15
    } else {
      angle += Math.sin(t * 1.1) * 0.25
    }
  }

  const tick = (now: number) => {
    if (!el) return
    // At most a few steps' catch-up, so a stall or a return to the tab never jumps it.
    pending = Math.min(pending + (lastTime ? now - lastTime : STEP_MS), STEP_MS * 4)
    lastTime = now
    const scroll = window.scrollY
    const steps = Math.floor(pending / STEP_MS)
    for (let i = 0; i < steps; i++) step(now, i === 0 ? scroll - lastScroll : 0)
    if (steps) lastScroll = scroll
    pending -= steps * STEP_MS

    el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%) rotate(${angle.toFixed(1)}deg)`
    const shown = Math.round(Math.min(1, 0.15 + Math.hypot(vx, vy) / 8) * 20) / 20
    if (trail && shown !== trailShown) {
      trail.style.opacity = String(shown)
      trailShown = shown
    }

    if (mode === 'returning' && y < -100) {
      land()
      return
    }
    frame = requestAnimationFrame(tick)
  }

  const land = () => {
    mode = 'home'
    el?.classList.remove('escort--out')
    cancelAnimationFrame(frame)
    frame = 0
  }

  const launch = () => {
    if (mode === 'escorting') return
    if (!el) {
      el = build()
      trail = el.querySelector<SVGPathElement>('.escort__trail')
      document.body.append(el)
    }
    // From home it comes in over the top of the screen, where the hero went.
    if (mode === 'home') {
      x = pointer.x + BESIDE.x
      y = -80
      vx = 0
      vy = 0
      angle = 90
    }
    mode = 'escorting'
    el.classList.add('escort--out')
    lastScroll = window.scrollY
    lastTime = 0
    pending = 0
    if (!frame) frame = requestAnimationFrame(tick)
  }
  const recall = () => {
    if (mode === 'escorting') mode = 'returning'
  }

  // The hero leaving the screen sends it out; coming back calls it home.
  const watch = new IntersectionObserver(
    ([entry]) => (entry?.isIntersecting ? recall() : launch()),
    { rootMargin: '0px 0px -25% 0px' },
  )
  watch.observe(hero)

  // A window narrowed to a phone's width, or reduced motion turned on, grounds it for good.
  const canFly = matchMedia(CAN_FLY)
  const still = matchMedia(STILL)
  const ground = () => {
    if (canFly.matches && !still.matches) return
    watch.disconnect()
    land()
    el?.remove()
    el = null
  }
  canFly.addEventListener('change', ground)
  still.addEventListener('change', ground)
}
