import { useEffect, useRef, useState } from 'react'

/** How long the minimap stays once the canvas stops moving. */
const MINIMAP_LINGER_MS = 900

/** The minimap helps only while finding your way: it shows as the canvas moves. */
export function useMovingMinimap() {
  const [moving, setMoving] = useState(false)
  const movingTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(movingTimer.current), [])

  function handleMoveStart(event: MouseEvent | TouchEvent | null) {
    // No event: the canvas moved itself (fitting on open), nobody is looking around.
    if (!event) return
    clearTimeout(movingTimer.current)
    setMoving(true)
  }

  function handleMoveEnd() {
    clearTimeout(movingTimer.current)
    movingTimer.current = setTimeout(() => setMoving(false), MINIMAP_LINGER_MS)
  }

  return { moving, handleMoveStart, handleMoveEnd }
}
