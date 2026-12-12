/**
 * The escort: once the hero scrolls away, one of its fighters breaks off and flies beside the
 * pointer down the page. The flight itself is in ./escort/flight.
 *
 * Desktop only, like the hero's scene: a pointer-and-hover screen wider than a phone, with no
 * reduced motion. Elsewhere nothing of it loads; where it flies, it loads once the page is idle.
 */
export const CAN_FLY = '(min-width: 60.01rem) and (hover: hover) and (pointer: fine)'
export const STILL = '(prefers-reduced-motion: reduce)'

export function initEscort() {
  const hero = document.querySelector<HTMLElement>('.hero')
  if (!hero || !matchMedia(CAN_FLY).matches || matchMedia(STILL).matches) return
  const start = () => import('./escort/flight').then(({ fly }) => fly(hero)).catch(() => undefined)
  if ('requestIdleCallback' in window) requestIdleCallback(start, { timeout: 2000 })
  else setTimeout(start, 500)
}
