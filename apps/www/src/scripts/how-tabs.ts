const AUTO_MS = 7000

/**
 * Tabs over panels, as on the home page's How it works and a product page's tour. The active tab's bar fills over a few seconds while
 * the section is on screen, then the next tab opens; hovering or focusing the section holds it,
 * and choosing a tab stops the turning for good. With reduced motion nothing turns by itself.
 */
export function initHowTabs(section: HTMLElement) {
  const list = section.querySelector<HTMLElement>('[data-how-tabs]')
  if (!list) return
  const tabs = [...list.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
  const panels = [...section.querySelectorAll<HTMLElement>('[data-how-panel]')]
  if (tabs.length === 0 || tabs.length !== panels.length) return

  list.hidden = false
  section.classList.add('is-tabbed')
  panels.forEach((p, i) => {
    p.setAttribute('role', 'tabpanel')
    p.setAttribute('aria-labelledby', tabs[i].id)
    p.tabIndex = 0
  })

  let active = 0
  const select = (index: number, focus = false) => {
    active = (index + tabs.length) % tabs.length
    tabs.forEach((t, i) => {
      const on = i === active
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
    })
    panels.forEach((p, i) => p.classList.toggle('is-active', i === active))
    if (focus) tabs[active].focus()
  }
  const stop = () => section.classList.add('is-manual')

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => {
      stop()
      select(i)
    })
  })
  list.addEventListener('keydown', (event) => {
    const keys: Record<string, number> = {
      ArrowRight: active + 1,
      ArrowLeft: active - 1,
      Home: 0,
      End: tabs.length - 1,
    }
    if (!(event.key in keys)) return
    event.preventDefault()
    stop()
    select(keys[event.key], true)
  })

  // Read on every turn, not once: under reduced motion the stylesheet cuts every animation to a
  // moment, so a bar that ended at once would otherwise turn the tabs on every frame.
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  section.style.setProperty('--how-ms', `${AUTO_MS}ms`)
  // The bar's fill is a CSS animation; its end moves the tabs on.
  list.addEventListener('animationend', (event) => {
    if (reduced.matches || section.classList.contains('is-manual')) return
    if ((event.target as HTMLElement).closest('[aria-selected="true"]')) select(active + 1)
  })
  new IntersectionObserver(
    ([entry]) => section.classList.toggle('is-playing', entry.isIntersecting),
    {
      threshold: 0.35,
    },
  ).observe(section)
}
