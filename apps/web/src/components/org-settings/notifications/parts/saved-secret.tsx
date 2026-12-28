import type { ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { Button } from '../../../ui/button'

interface SavedSecretProps {
  /** Before the date: "n8n.example.com", or a header's name. */
  name?: string
  /** "Saved 25 Dec". */
  note: string
  /** What Replace replaces, for screen readers: "address". */
  replaces: string
  onReplace: () => void
  /** The button's words, when not Replace. */
  action?: string
  disabled?: boolean
  /** After Replace, e.g. a remove button. */
  children?: ReactNode
}

/** A secret that is saved and can only be replaced: it is never shown. */
export function SavedSecret({
  name,
  note,
  replaces,
  onReplace,
  action = 'Replace',
  disabled = false,
  children,
}: SavedSecretProps) {
  return (
    <div className="flex min-h-10 items-center gap-2 rounded-md border border-input bg-muted/30 py-1 pl-3 pr-1.5">
      <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
        {name && <span className="min-w-0 truncate text-sm text-foreground">{name}</span>}
        <span className="text-xs text-muted-foreground">{note}</span>
      </span>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={disabled}
        onClick={onReplace}
        aria-label={action === 'Replace' ? `Replace ${replaces}` : undefined}
      >
        {action}
      </Button>
      {children}
    </div>
  )
}
