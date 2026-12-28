import type { ReactNode } from 'react'
import { Check, Loader2, X } from 'lucide-react'

const MARKS = {
  working: <Loader2 className="size-4 shrink-0 animate-spin text-primary-ink" aria-hidden="true" />,
  done: <Check className="size-4 shrink-0 text-status-success" aria-hidden="true" />,
  not: <X className="size-4 shrink-0" aria-hidden="true" />,
}

/** One line of what happened, or happens now. */
export function ChatLine({ mark, children }: { mark: keyof typeof MARKS; children: ReactNode }) {
  return (
    <p
      role={mark === 'working' ? 'status' : undefined}
      className={`flex items-center gap-2.5 text-sm ${mark === 'working' ? 'text-foreground' : 'text-muted-foreground'}`}
    >
      {MARKS[mark]}
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
    </p>
  )
}
