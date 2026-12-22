import { CircleCheck, CircleX, Lock, TriangleAlert } from 'lucide-react'
import { plural } from '../../lib/plural'
import { cn } from '../../lib/utils'
import { useIdeStore } from '../../stores/ide-store'

/** The line itself, under the workflow's Code view and the Scripts & nodes editor alike. */
export function StatusBarFrame({ children }: { children: React.ReactNode }) {
  return (
    <div
      aria-label="Workspace status"
      className="flex h-8 shrink-0 items-center gap-0.5 border-t border-border bg-card px-2 text-2xs text-muted-foreground"
    >
      {children}
    </div>
  )
}

export function ProblemsItem({
  errors,
  warnings,
  onClick,
}: {
  errors: number
  warnings: number
  onClick: () => void
}) {
  return (
    <StatusItem onClick={onClick} title="Show problems">
      {errors === 0 && warnings === 0 && (
        <>
          <CircleCheck aria-hidden="true" className="size-3.5 text-status-success" />
          No problems
        </>
      )}
      {errors > 0 && (
        <span className="flex items-center gap-1 text-status-error">
          <CircleX aria-hidden="true" className="size-3.5" />
          {plural(errors, 'error')}
        </span>
      )}
      {warnings > 0 && (
        <span className="flex items-center gap-1 text-status-warning">
          <TriangleAlert aria-hidden="true" className="size-3.5" />
          {plural(warnings, 'warning')}
        </span>
      )}
    </StatusItem>
  )
}

export function ReadOnlyNote() {
  return (
    <span className="inline-flex items-center gap-1 px-2" title="This file can’t be edited here">
      <Lock className="h-3 w-3" />
      Read-only
    </span>
  )
}

export function CursorItem() {
  const cursor = useIdeStore((s) => s.cursor)

  function handleGoToLine() {
    useIdeStore.getState().editorHandle?.trigger('editor.action.gotoLine')
  }

  return (
    <StatusItem onClick={handleGoToLine} title="Go to line">
      <span className="tabular-nums">
        Ln {cursor.line}, Col {cursor.column}
      </span>
    </StatusItem>
  )
}

export function StatusKeys({ children }: { children: string }) {
  return <kbd className="font-sans text-muted-foreground/80">{children}</kbd>
}

/** One button on the line; `on` while what it shows is on screen. */
export function StatusItem({
  onClick,
  title,
  on = false,
  children,
}: {
  onClick: () => void
  title: string
  /** What it shows is on screen. */
  on?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded px-2 transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        on && 'bg-muted/70 text-foreground',
      )}
    >
      {children}
    </button>
  )
}
