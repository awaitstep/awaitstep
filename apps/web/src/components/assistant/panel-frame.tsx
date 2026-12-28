import type { AnimationEventHandler, KeyboardEvent, ReactNode } from 'react'
import { PanelRight, PictureInPicture2, SquarePen, X } from 'lucide-react'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'

interface PanelFrameProps {
  /** Where on the page it sits. */
  className: string
  /** Set once something has been said, and not while that is being answered. */
  onNewChat?: () => void
  /** Where it can sit in two places: beside the page, or in its corner. */
  move?: { beside: boolean; onMove: () => void }
  /** On its way out: nothing in it can be pressed. */
  closing?: boolean
  onMoved?: AnimationEventHandler
  onClose: () => void
  children: ReactNode
}

/** The Assistant's panel, around one chat. */
export function PanelFrame({
  className,
  onNewChat,
  move,
  closing,
  onMoved,
  onClose,
  children,
}: PanelFrameProps) {
  // The page's own keys (the canvas's delete, undo, A) must not act on what is typed here.
  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    event.stopPropagation()
  }

  return (
    <aside
      aria-label="Steppy"
      inert={closing}
      onKeyDown={handleKeyDown}
      onAnimationEnd={onMoved}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
      className={cn('flex flex-col border-border bg-card', className)}
    >
      {/* As the panels beside it in the Code view have theirs. */}
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-border pl-4 pr-2">
        <h2 className="flex-1 text-xs font-semibold text-foreground">Steppy</h2>
        {onNewChat && (
          <PanelButton label="New chat" onClick={onNewChat}>
            <SquarePen aria-hidden="true" />
          </PanelButton>
        )}
        {move && (
          <PanelButton
            label={move.beside ? 'Move to the corner' : 'Move to the side'}
            onClick={move.onMove}
            // A phone has one place for it: the whole page.
            className="max-md:hidden"
          >
            {move.beside ? (
              <PictureInPicture2 aria-hidden="true" />
            ) : (
              <PanelRight aria-hidden="true" />
            )}
          </PanelButton>
        )}
        <PanelButton label="Close" onClick={onClose}>
          <X aria-hidden="true" />
        </PanelButton>
      </header>
      {children}
    </aside>
  )
}

/** Reversed, so the browser keeps the newest line in view as it grows. */
export function PanelScroll({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-5 py-4">
      <div className="mb-auto">{children}</div>
    </div>
  )
}

function PanelButton({
  label,
  onClick,
  className,
  children,
}: {
  label: string
  onClick: () => void
  className?: string
  children: ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={onClick}
      aria-label={label}
      title={label}
      className={cn('size-9 text-muted-foreground md:size-7', className)}
    >
      {children}
    </Button>
  )
}
