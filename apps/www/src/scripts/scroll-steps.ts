/**
 * A pinned run of steps: while the section is pinned, scroll position picks the step. Each step
 * gets an equal share of the scroll; the active beat's bar fills through its share and its panel
 * shows. Used by the home page's How it works.
 *
 * Markup: `[data-steps]` holding `.loop__track > .loop__pin`, the beats (`.loop__beats li`) and as
 * many panels (`.loop__shot`). Without script, or where `when` does not match, nothing is pinned
 * and the panels show one after another.
 */
export function initScrollSteps(section: HTMLElement, when?: MediaQueryList) {
  const track = section.querySelector<HTMLElement>('.loop__track')
  const pin = section.querySelector<HTMLElement>('.loop__pin')
  const beats = [...section.querySelectorAll<HTMLElement>('.loop__beats li')]
  const shots = [...section.querySelectorAll<HTMLElement>('.loop__shot')]
  // On a phone the home steps show titles only; the active step's line shows under them.
  const now = section.querySelector<HTMLElement>('.loop__now')
  if (!track || !pin || beats.length === 0 || beats.length !== shots.length) return

  let active = -1
  let queued = false
  const update = () => {
    queued = false
    if (!section.classList.contains('is-pinned')) return
    const travel = track.offsetHeight - pin.offsetHeight
    const progress =
      travel > 0 ? Math.min(0.9999, Math.max(0, -track.getBoundingClientRect().top / travel)) : 0
    const at = progress * beats.length
    const index = Math.floor(at)
    beats.forEach((b, i) =>
      b.style.setProperty('--p', String(i < index ? 1 : i === index ? at - index : 0)),
    )
    if (index === active) return
    active = index
    beats.forEach((b, i) =>
      i === index ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current'),
    )
    shots.forEach((s, i) => s.classList.toggle('is-active', i === index))
    if (now) now.textContent = beats[index].querySelector('p')?.textContent ?? ''
  }
  const onScroll = () => {
    if (!queued) {
      queued = true
      requestAnimationFrame(update)
    }
  }
  const setPinned = () => {
    const pinned = !when || when.matches
    section.classList.toggle('is-pinned', pinned)
    active = -1
    if (pinned) update()
  }
  addEventListener('scroll', onScroll, { passive: true })
  addEventListener('resize', onScroll)
  when?.addEventListener('change', setPinned)
  setPinned()
}
