import type { ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'

interface ProblemCardProps {
  title: string
  line?: string
  /** The one thing to do about it. */
  action?: ReactNode
}

/** Something stands in the way: what, why, and one button. */
export function ProblemCard({ title, line, action }: ProblemCardProps) {
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-2 rounded-lg border border-status-warning/40 bg-tone-warn p-3.5 text-sm"
    >
      <p className="flex items-center gap-2 font-medium">
        <TriangleAlert className="size-4 shrink-0 text-status-warning" aria-hidden="true" />
        {title}
      </p>
      {line && <p className="text-muted-foreground">{line}</p>}
      {action && <div className="pt-1">{action}</div>}
    </div>
  )
}
