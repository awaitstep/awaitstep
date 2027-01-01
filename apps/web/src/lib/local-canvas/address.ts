import { useSyncExternalStore } from 'react'

/**
 * The page's place lives in its address (`?workflow=…`, `?at=…`), so the
 * browser's back button and a reload both return to it. The key after `#`
 * is kept as it is.
 */
const MOVED = 'popstate'

/** Asked before the browser's back or forward button takes the page elsewhere: true keeps it here. */
let holdsBack: (() => boolean) | null = null
let here = typeof window === 'undefined' ? '' : window.location.href

/** Sets what may hold a step back or forward (unsaved work); null lets every step through. */
export function setLeaveGuard(guard: (() => boolean) | null) {
  holdsBack = guard
}

function subscribe(onMove: () => void): () => void {
  function handleMove() {
    // The browser already moved: when held, the address is put back and nothing redraws.
    if (window.location.href !== here && holdsBack?.()) {
      window.history.pushState(null, '', here)
      return
    }
    here = window.location.href
    onMove()
  }
  window.addEventListener(MOVED, handleMove)
  return () => window.removeEventListener(MOVED, handleMove)
}

const search = () => window.location.search

/** The value of one address parameter, redrawn when the address moves. */
export function useAddressParam(name: string): string | null {
  const now = useSyncExternalStore(subscribe, search, search)
  return new URLSearchParams(now).get(name)
}

/** Moves to an address with these parameters set (null removes one), as a step back can undo. */
export function goTo(params: Record<string, string | null>) {
  const address = new URL(window.location.href)
  for (const [name, value] of Object.entries(params)) {
    if (value === null || value === '') address.searchParams.delete(name)
    else address.searchParams.set(name, value)
  }
  if (address.href === window.location.href) return
  window.history.pushState(null, '', address)
  here = address.href
  window.dispatchEvent(new PopStateEvent(MOVED))
}
