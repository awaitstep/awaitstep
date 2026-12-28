import type { KeyboardEvent, ReactNode } from 'react'
import { SquarePen, X } from 'lucide-react'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'

interface PanelFrameProps {
  /** Where on the page it sits. */
  className: string
  /** Set once something has been said, and not while that is being answered. */
  onNewChat?: () => void
  onClose: () => void
  children: ReactNode
}

/** The Assistant's panel, around one chat. */
export function PanelFrame({ className, onNewChat, onClose, children }: PanelFrameProps) {
  // The page's own keys (the canvas's delete, undo, A) must not act on what is typed here.
  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    event.stopPropagation()
  }

  return (
    <aside
      aria-label="Assistant"
      onKeyDown={handleKeyDown}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
      className={cn('flex flex-col border-border bg-card', className)}
    >
      <header className="flex h-14 shrink-0 items-center gap-1 pl-5 pr-3">
        <h2 className="flex-1 text-sm font-semibold">Assistant</h2>
        {onNewChat && (
          <PanelButton label="New chat" onClick={onNewChat}>
            <SquarePen aria-hidden="true" />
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
  children,
}: {
  label: string
  onClick: () => void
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
      className="size-8 text-muted-foreground"
    >
      {children}
    </Button>
  )
}
