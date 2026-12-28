import { useId, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '../../../lib/utils'

interface RunSectionProps {
  title: string
  /** A short line beside the title. */
  meta?: ReactNode
  /** Controls at the head's right, shown while it is open. */
  actions?: ReactNode
  open: boolean
  onToggle: () => void
  /** Drawn only while it is open. */
  children: ReactNode
}

/** A full-width part of the run page that opens and closes. */
export function RunSection({ title, meta, actions, open, onToggle, children }: RunSectionProps) {
  const bodyId = useId()
  return (
    <section className="min-w-0 overflow-hidden rounded border border-border bg-card">
      <div className="flex flex-wrap items-center">
        {/* On a phone the line beside the title is cut first; with no room left the controls wrap. */}
        <h3 className="min-w-0 flex-[1_1_140px] sm:flex-auto">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? bodyId : undefined}
            onClick={onToggle}
            className="flex min-h-10 w-full items-center gap-2 px-3 sm:min-h-12 sm:gap-2.5 sm:px-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <RowChevron open={open} />
            <span className="shrink-0 text-sm font-semibold text-foreground">{title}</span>
            <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
              {meta}
            </span>
          </button>
        </h3>
        {open && actions && (
          <div className="flex max-w-full flex-wrap items-center gap-1 px-1.5 py-1 sm:gap-3 sm:px-3 sm:py-1.5">
            {actions}
          </div>
        )}
      </div>
      {open && (
        <div id={bodyId} className="border-t border-border">
          {children}
        </div>
      )}
    </section>
  )
}

export function RowChevron({ open }: { open: boolean }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={cn(
        'size-3.5 shrink-0 text-muted-foreground transition-transform',
        open && 'rotate-90',
      )}
    />
  )
}
