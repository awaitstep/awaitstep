import { isPlainClick } from './clicks'
import { initScrollSteps } from './scroll-steps'

/**
 * The hero video: a recorded pass through the dashboard. It plays and loops unless the visitor
 * prefers reduced motion, has asked to save data or is on a phone-sized screen (where the 700 KB
 * file would hold up the page on mobile data), and pauses while off screen. Otherwise, and
 * without script, the poster stands still.
 */
function initHeroVideo() {
  const video = document.querySelector<HTMLVideoElement>('[data-hero-video]')
  if (!video || matchMedia('(prefers-reduced-motion: reduce), (max-width: 40rem)').matches) return
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) return
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) void video.play().catch(() => undefined)
    else video.pause()
  }).observe(video)
}

/** The How it works section, pinned while scrolling picks its step. */
function initSteps() {
  const section = document.querySelector<HTMLElement>('[data-steps]')
  if (section) initScrollSteps(section)
}

/**
 * The demo overlay: the hero's "Watch the demo" link opens the one-minute demo in a modal and
 * plays it from the start with sound. Its only control is a mute button; closing it (the button,
 * Escape, or a click outside the video) pauses it. Without script the link opens the video file
 * itself.
 */
function initDemo() {
  const open = document.querySelector<HTMLAnchorElement>('[data-demo-open]')
  const dialog = document.querySelector<HTMLDialogElement>('[data-demo]')
  const video = dialog?.querySelector('video')
  if (!open || !dialog || !video) return
  open.addEventListener('click', (event) => {
    // Cmd, Ctrl, Shift or a middle click opens the video in a new tab, as with any link.
    if (!isPlainClick(event)) return
    event.preventDefault()
    dialog.showModal()
    video.currentTime = 0
    void video.play().catch(() => undefined)
  })
  dialog.querySelector('[data-demo-close]')?.addEventListener('click', () => dialog.close())
  const sound = dialog.querySelector<HTMLButtonElement>('[data-demo-sound]')
  sound?.addEventListener('click', () => {
    video.muted = !video.muted
    const label = video.muted ? 'Unmute' : 'Mute'
    sound.setAttribute('aria-label', label)
    sound.title = label
    sound.toggleAttribute('data-muted', video.muted)
  })
  // The video fills the dialog, so only a click on the backdrop lands on the dialog element itself.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close()
  })
  dialog.addEventListener('close', () => video.pause())
}

export function initPage() {
  initSteps()
  initHeroVideo()
  initDemo()
}
