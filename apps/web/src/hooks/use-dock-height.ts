import { useCallback, useRef, type RefCallback, type RefObject } from 'react'

const DOCK_HEIGHT = '--dock-height'

/**
 * Keeps the open dock's height in `--dock-height` on the row it is in, for
 * what floats over that row. Written straight to the element, so dragging the
 * dock draws nothing again. Returns the refs of the row and of the dock.
 */
export function useDockHeight(): [RefObject<HTMLDivElement | null>, RefCallback<HTMLDivElement>] {
  const row = useRef<HTMLDivElement | null>(null)
  const dock = useCallback((element: HTMLDivElement | null) => {
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) row.current?.style.setProperty(DOCK_HEIGHT, `${entry.contentRect.height}px`)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      row.current?.style.removeProperty(DOCK_HEIGHT)
    }
  }, [])
  return [row, dock]
}
