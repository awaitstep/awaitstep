/**
 * Plays the hero's stories along its line. Each story takes the last one's place at once, whole
 * and faint, and a run travels stop by stop, bringing each step to life. A last step marked as
 * failing first shows that, then goes through. It holds while the pointer rests on the line,
 * while the line is out of view, and while the pause button, which stops the integrations too, is
 * on. With reduced motion the story on show stands complete instead.
 */

/** How long the run stays at each point, in ms. */
const STAY = {
  ahead: 900,
  step: 1350,
  clock: 2300,
  failed: 1700,
  done: 3400,
  leaving: 750,
  held: 300,
}

export function initHeroStories() {
  const root = document.querySelector<HTMLElement>('[data-hero-stories]')
  const stage = root?.querySelector<HTMLElement>('.stories__stage')
  if (!root || !stage) return
  // Each stop's objects and captions, both in story order.
  const stopEls = [...root.querySelectorAll<HTMLElement>('.stories__stop')]
  const stops = stopEls.map((stop) =>
    [...stop.querySelectorAll<HTMLElement>('[data-story-part]')].map((el) => ({
      el,
      story: Number(el.dataset.storyPart),
    })),
  )
  const count = Math.max(...stops.flat().map((part) => part.story)) + 1
  const last = stops.length - 1
  const names = [...root.querySelectorAll<HTMLElement>('[data-story-name]')]

  const partsAt = (stop: number, story: number) =>
    (stops[stop] ?? []).filter((part) => part.story === story).map((part) => part.el)
  /** Shows a story's step at a stop, faint while it is still ahead. */
  const show = (stop: number, story: number, ahead = false) =>
    stops[stop]?.forEach(({ el, story: own }) => {
      el.classList.toggle('is-on', own === story)
      el.classList.toggle('is-ahead', own === story && ahead)
    })
  /** Marks the step playing: a narrow screen centres it and shows its caption alone. */
  const setCurrent = (current: number) =>
    stopEls.forEach((el, stop) => el.classList.toggle('is-current', stop === current))
  const setFailing = (story: number, failing: boolean) =>
    partsAt(last, story).forEach((el) => el.classList.toggle('is-failing', failing))

  let hovered = false
  stage.addEventListener('pointerenter', (event) => (hovered = event.pointerType === 'mouse'))
  stage.addEventListener('pointerleave', () => (hovered = false))
  let paused = false
  const pause = root.querySelector<HTMLButtonElement>('[data-stories-pause]')
  pause?.addEventListener('click', () => {
    paused = !paused
    pause.setAttribute('aria-label', paused ? 'Play animations' : 'Pause animations')
    root.closest('.first-screen')?.classList.toggle('is-paused', paused)
  })
  const cover = document.querySelector('[data-hero-cover]')
  /** Whether any of the line shows: not scrolled away, nor under the page that slides over it. */
  const inView = () => {
    const line = stage.getBoundingClientRect()
    const foot = Math.min(innerHeight, cover?.getBoundingClientRect().top ?? innerHeight)
    return line.bottom > 0 && line.top < foot
  }

  const stay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  const still = matchMedia('(prefers-reduced-motion: reduce)')
  /** Waits, then for as long as the line is held. False once motion is turned off. */
  const wait = async (ms: number) => {
    await stay(ms)
    while (!still.matches && (paused || hovered || !inView())) await stay(STAY.held)
    return !still.matches
  }

  /** The whole story, finished: what stands while motion is off. */
  const finish = (story: number) => {
    root.classList.remove('is-before', 'is-past')
    root.style.removeProperty('--at')
    setFailing(story, false)
    setCurrent(-1)
    stops.forEach((_, stop) => show(stop, story))
  }

  /** Plays a story through; false if motion was turned off before its end. */
  const play = async (story: number) => {
    root.classList.remove('is-past')
    root.classList.add('is-before')
    stops.forEach((_, stop) => show(stop, story, true))
    names.forEach((el, own) => el.classList.toggle('is-on', own === story))
    setCurrent(0)
    if (!(await wait(STAY.ahead))) return false
    root.classList.remove('is-before')
    for (const stop of stops.keys()) {
      const parts = partsAt(stop, story)
      const failsFirst = stop === last && parts.some((el) => 'failsFirst' in el.dataset)
      if (failsFirst) setFailing(story, true)
      root.style.setProperty('--at', String(stop))
      setCurrent(stop)
      show(stop, story)
      if (failsFirst) {
        if (!(await wait(STAY.failed))) return false
        setFailing(story, false)
      }
      const clock = parts.some((el) => el.querySelector('.story-clock'))
      if (!(await wait(stop === last ? STAY.done : clock ? STAY.clock : STAY.step))) return false
    }
    root.classList.add('is-past')
    return wait(STAY.leaving)
  }

  const run = async () => {
    for (let story = 0; ;) {
      if (!still.matches && (await play(story))) {
        story = (story + 1) % count
        continue
      }
      finish(story)
      await new Promise((resolve) => still.addEventListener('change', resolve, { once: true }))
    }
  }
  void run()
}
