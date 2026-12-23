import { isPlainClick } from './clicks'
import { initCopy, initPair } from './home-sections'
import { initHowTabs } from './how-tabs'
import { initHeroStories } from './hero-stories'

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

/**
 * The page slides over the pinned hero, so a link in it can take the keyboard's focus while
 * covered: the page goes back to the top to show it. Where the hero scrolls away with the page,
 * the browser brings the link into view by itself.
 */
function initHeroFocus() {
  const hero = document.querySelector<HTMLElement>('.hero')
  const cover = document.querySelector('[data-hero-cover]')
  if (!hero || !cover) return
  hero.addEventListener('focusin', (event) => {
    const target = event.target as Element
    if (!target.matches(':focus-visible') || getComputedStyle(hero).position !== 'sticky') return
    const covered = target.getBoundingClientRect().bottom > cover.getBoundingClientRect().top
    if (covered) window.scrollTo({ top: 0 })
  })
}

export function initPage() {
  initHeroFocus()
  initHeroStories()
  initDemo()
  const how = document.querySelector<HTMLElement>('[data-how]')
  if (how) initHowTabs(how)
  initPair()
  initCopy()
}
