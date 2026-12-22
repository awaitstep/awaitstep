import { useCallback, useRef, useState } from 'react'

/** How far a list may be from its end and still count as there: sizes can be fractions of a pixel. */
const SLACK_PX = 2

/**
 * Whether a scrolling element has more above or below what shows, kept
 * current as it scrolls and as it or its content resizes. A callback ref owns
 * the listeners, so they come and go with the element.
 */
export function useScrollEdges() {
  const [edges, setEdges] = useState({ above: false, below: false })
  const cleanup = useRef<(() => void) | null>(null)

  const ref = useCallback((element: HTMLElement | null) => {
    cleanup.current?.()
    cleanup.current = null
    if (!element) return
    function measure() {
      const { scrollTop, clientHeight, scrollHeight } = element!
      const above = scrollTop > SLACK_PX
      const below = scrollTop + clientHeight < scrollHeight - SLACK_PX
      setEdges((now) => (now.above === above && now.below === below ? now : { above, below }))
    }
    measure()
    element.addEventListener('scroll', measure, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    if (element.firstElementChild) observer?.observe(element.firstElementChild)
    cleanup.current = () => {
      element.removeEventListener('scroll', measure)
      observer?.disconnect()
    }
  }, [])

  return [ref, edges] as const
}
