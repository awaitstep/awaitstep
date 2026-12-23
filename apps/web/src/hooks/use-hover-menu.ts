import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'

// Long enough that crossing the button on the way elsewhere opens nothing.
const OPEN_DELAY_MS = 150
// Long enough to cross the gap between the button and the menu.
const CLOSE_DELAY_MS = 220

/**
 * A menu that opens when a mouse rests on its button, and also on a press, for
 * touch and keyboard. One opened by hover closes when the pointer leaves both;
 * a press keeps it open until it is dismissed.
 */
export function useHoverMenu() {
  const [open, setOpen] = useState(false)
  const [pressed, setPressed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  function show(byPress: boolean) {
    clearTimeout(timer.current)
    setOpen(true)
    setPressed(byPress)
  }

  function close() {
    clearTimeout(timer.current)
    // `pressed` stays as it was: closing decides from it where the focus goes.
    setOpen(false)
  }

  function handlePointerEnter(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return
    clearTimeout(timer.current)
    if (!open) timer.current = setTimeout(() => show(false), OPEN_DELAY_MS)
  }

  function handlePointerLeave(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return
    clearTimeout(timer.current)
    if (open && !pressed) timer.current = setTimeout(close, CLOSE_DELAY_MS)
  }

  function handlePress(event: MouseEvent) {
    // The popover's own toggle would close a menu the hover has just opened.
    event.preventDefault()
    if (open && pressed) close()
    else show(true)
  }

  function handleOpenChange(next: boolean) {
    if (!next) close()
  }

  return {
    open,
    pressed,
    close,
    onOpenChange: handleOpenChange,
    hoverProps: { onPointerEnter: handlePointerEnter, onPointerLeave: handlePointerLeave },
    onPress: handlePress,
  }
}
