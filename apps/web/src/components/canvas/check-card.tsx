import type { ReactNode } from 'react'
import { AlertCircle, AlertTriangle, X } from 'lucide-react'
import { cn } from '../../lib/utils'
import { isToolPanelOpen, useCanvasLayoutStore } from '../../stores/canvas-layout-store'
import { Button } from '../ui/button'

/**
 * How the canvas moves to a step picked from a check card: no larger than
 * drawn, and in the part of the canvas the card leaves free.
 */
export const BESIDE_CHECK_CARD = {
  maxZoom: 1,
  padding: { top: '40px', right: '40px', bottom: '400px', left: '40px' },
} as const

interface CheckCardProps {
  title: string
  /** One line under the title: what was found. */
  summary: ReactNode
  /** Left out for a card that stays until what it says is fixed. */
  onClose?: () => void
  /** A width of its own, where the canvas has less room than the editor's. */
  className?: string
  children?: ReactNode
}

/** What a check found, in a card above its button at the canvas's bottom right. */
export function CheckCard({ title, summary, onClose, className, children }: CheckCardProps) {
  // A tool opened after the check covers it; closing that brings the result back.
  const covered = useCanvasLayoutStore(isToolPanelOpen)
  if (covered) return null

  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-h-0 max-h-[min(320px,45vh)] w-[min(600px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg',
        className,
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 py-2 pl-3 pr-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs font-semibold text-foreground">{title}</span>
          <span role="status" className="text-2xs text-muted-foreground">
            {summary}
          </span>
        </div>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClose}
            title="Close"
            aria-label={`Close ${title}`}
            className="size-7 text-muted-foreground"
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>
      {children && (
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-border/60 p-1.5">
          {children}
        </div>
      )}
    </section>
  )
}

interface CheckIssueRowProps {
  severity: 'error' | 'warning'
  nodeName?: string | null
  message: string
  /** Missing when the problem is not about one step. */
  onOpen?: () => void
}

/** One problem in a check card; pressing it goes to its step. */
export function CheckIssueRow({ severity, nodeName, message, onOpen }: CheckIssueRowProps) {
  const Icon = severity === 'error' ? AlertCircle : AlertTriangle
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onOpen}
      disabled={!onOpen}
      className="h-auto w-full items-start justify-start gap-2 whitespace-normal px-2 py-1.5 text-left text-xs font-normal text-foreground hover:bg-muted disabled:opacity-100 [&_svg]:size-3.5"
    >
      <Icon
        aria-label={severity === 'error' ? 'Error' : 'Warning'}
        className={cn('mt-px', severity === 'error' ? 'text-status-error' : 'text-status-warning')}
      />
      <span className="min-w-0 break-words">
        {nodeName && !message.includes(nodeName) && (
          <span className="font-semibold">{nodeName}: </span>
        )}
        {message}
      </span>
    </Button>
  )
}
