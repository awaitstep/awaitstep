import type { ReactNode } from 'react'
import { useInAnswer } from './answer-row'
import { Character } from './character'

interface ProblemCardProps {
  title: string
  line?: string
  /** The one thing to do about it. */
  action?: ReactNode
  /** Its face; none inside an answer, which has one beside it. */
  mood?: 'sorry' | 'zz'
}

/** Something stands in the way: what, why, and one button. */
export function ProblemCard({ title, line, action, mood = 'sorry' }: ProblemCardProps) {
  const inAnswer = useInAnswer()
  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg border border-status-warning/40 bg-tone-warn px-3 py-2.5 text-xs"
    >
      {!inAnswer && <Character mood={mood} className="size-11" />}
      <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5 [overflow-wrap:anywhere]">
        <p className="text-[13px] font-semibold leading-5">{title}</p>
        {line && <p className="text-muted-foreground">{line}</p>}
        {action && <div className="pt-1">{action}</div>}
      </div>
    </div>
  )
}
