/**
 * The hero's delivery run, in three.js, set like an old arcade game: chunky pixels, scanlines,
 * square stars, a moon and a galaxy. Workflows are lines of small space stations, one per step;
 * fighters launch from planets, join a workflow and fly it to its delivery station, the way runs
 * move through their steps. Most deliver. Some fail at a step, burst into debris and retry on
 * their own; a few are lost, tumbling, until someone clicks them to retry. Over the hero the
 * pointer is a fighter too. The scene itself is in ./hero.
 *
 * three.js loads only when the scene will play: a pointer-and-hover screen wider than a phone,
 * no reduced motion, no data saving, WebGL available. Elsewhere the stylesheet shows a still frame
 * of it. The render loop pauses while the hero is off screen, and in every window of the site but
 * the one in use.
 */
function canPlay(): boolean {
  if (!matchMedia('(min-width: 60.01rem) and (hover: hover) and (pointer: fine)').matches)
    return false
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (connection?.saveData) return false
  const probe = document.createElement('canvas')
  return Boolean(probe.getContext('webgl2') ?? probe.getContext('webgl'))
}

export function initHeroScene() {
  const root = document.querySelector<HTMLElement>('[data-hero-scene]')
  const canvas = root?.querySelector<HTMLCanvasElement>('canvas')
  if (!root || !canvas || !canPlay()) return
  // After the page has settled, so the hero's text and first paint never wait on three.js.
  const start = () =>
    import('./hero/run').then(({ run }) => run(root, canvas)).catch(() => undefined)
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 1500 })
  else setTimeout(start, 300)
}
