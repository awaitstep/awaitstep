/**
 * The nav every page shares. Over a full-bleed hero it starts see-through and turns solid once
 * the hero scrolls away. On narrow screens its links fold into a menu button: Escape or a click
 * on a link closes the menu and focus returns to the button. Without script the links stay listed.
 */
/** The nav is see-through only while the page sits at its top: once anything scrolls under it, it
    takes its frosted ground, so the hero's own text never shows through it unblurred. Over a pinned
    hero nothing does until the page has slid up over it as far as the nav. */
function initNavSurface(nav: HTMLElement) {
  if (!nav.hasAttribute('data-over-hero')) return
  const hero = document.querySelector('.hero')
  const cover = document.querySelector('[data-hero-cover]')
  const update = () => {
    // Pinned or not depends on the window's size (styles/home/hero.css), so it is read each time.
    const pinned = hero && getComputedStyle(hero).position === 'sticky'
    const solid =
      pinned && cover ? cover.getBoundingClientRect().top <= nav.offsetHeight : window.scrollY > 0
    nav.classList.toggle('is-solid', solid)
  }
  window.addEventListener('scroll', update, { passive: true })
  window.addEventListener('resize', update)
  update()
}

function initNavMenu(nav: HTMLElement) {
  const toggle = nav.querySelector<HTMLButtonElement>('[data-nav-toggle]')
  const menu = nav.querySelector<HTMLElement>('[data-nav-menu]')
  if (!toggle || !menu) return
  toggle.hidden = false

  const setOpen = (open: boolean) => {
    toggle.setAttribute('aria-expanded', String(open))
    nav.classList.toggle('is-open', open)
  }
  const close = () => {
    if (toggle.getAttribute('aria-expanded') !== 'true') return
    setOpen(false)
    toggle.focus()
  }

  toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'))
  menu.addEventListener('click', (event) => {
    if ((event.target as Element).closest('a')) setOpen(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') close()
  })
  // A tap anywhere outside the nav closes the menu, as it would close any popover.
  document.addEventListener('click', (event) => {
    if (nav.classList.contains('is-open') && !nav.contains(event.target as Node)) setOpen(false)
  })
  // Growing past the menu breakpoint closes it, so a wide screen never keeps the open panel.
  matchMedia('(min-width: 64.0625rem)').addEventListener('change', (event) => {
    if (event.matches) setOpen(false)
  })
}

/** How long the Product menu stays open after the pointer leaves it, so cutting a corner on the
 * way into the panel does not close it. */
const CLOSE_GRACE_MS = 250

/**
 * A menu on a wide screen: the button opens and closes its panel; Escape, a click elsewhere,
 * following a link or opening the other menu closes it, and a page restored by Back opens with it
 * closed. Hovering opens it too, for mouse users.
 */
function initNavGroup(group: HTMLElement, closeOthers: (open: HTMLElement) => void) {
  const toggle = group.querySelector<HTMLButtonElement>('[data-nav-group-toggle]')
  if (!toggle) return () => {}
  let pinned = false
  const setOpen = (open: boolean) => {
    toggle.setAttribute('aria-expanded', String(open))
    group.classList.toggle('is-open', open)
    if (open) closeOthers(group)
    else pinned = false
  }
  const wide = matchMedia('(min-width: 64.0625rem) and (hover: hover)')
  // Hovering opens the panel; the click that usually follows a hover keeps it open (and pins it
  // there when the pointer leaves) instead of closing it again.
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true'
    if (open && !pinned && wide.matches) {
      pinned = true
      return
    }
    pinned = !open
    setOpen(!open)
  })
  let closeTimer: ReturnType<typeof setTimeout> | undefined
  group.addEventListener('mouseenter', () => {
    clearTimeout(closeTimer)
    if (wide.matches) setOpen(true)
  })
  const focusInside = () => group.contains(document.activeElement)
  group.addEventListener('mouseleave', () => {
    if (!wide.matches || pinned || focusInside()) return
    closeTimer = setTimeout(() => setOpen(false), CLOSE_GRACE_MS)
  })
  group.addEventListener('click', (event) => {
    if ((event.target as Element).closest('.nav__panel a')) setOpen(false)
  })
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) setOpen(false)
  })
  group.addEventListener('focusout', (event) => {
    if (!group.contains(event.relatedTarget as Node | null)) setOpen(false)
  })
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || toggle.getAttribute('aria-expanded') !== 'true') return
    const hadFocus = focusInside()
    setOpen(false)
    if (hadFocus) toggle.focus()
  })
  document.addEventListener('click', (event) => {
    if (!group.contains(event.target as Node)) setOpen(false)
  })
  return () => {
    clearTimeout(closeTimer)
    if (toggle.getAttribute('aria-expanded') === 'true') setOpen(false)
  }
}

function initNavGroups(nav: HTMLElement) {
  const closers = new Map<HTMLElement, () => void>()
  const closeOthers = (open: HTMLElement) => {
    for (const [group, close] of closers) if (group !== open) close()
  }
  for (const group of nav.querySelectorAll<HTMLElement>('[data-nav-group]')) {
    closers.set(group, initNavGroup(group, closeOthers))
  }
}

/** Wires the nav, and marks the page ready so the head script's no-script fallback stands down. */
export function initSite() {
  document.documentElement.setAttribute('data-site-ready', '')
  const nav = document.querySelector<HTMLElement>('[data-nav]')
  if (!nav) return
  initNavSurface(nav)
  initNavMenu(nav)
  initNavGroups(nav)
}
