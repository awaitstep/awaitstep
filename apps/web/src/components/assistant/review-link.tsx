import { Button } from '../ui/button'

/** In the editor's bar while Steppy's changes wait: opens the chat they are decided in. */
export function ReviewLink({ onOpen }: { onOpen: (() => void) | null }) {
  function handleOpen() {
    onOpen?.()
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={handleOpen}
      className="h-8 px-2 text-xs text-status-warning hover:text-status-warning"
    >
      Changes to review
    </Button>
  )
}
