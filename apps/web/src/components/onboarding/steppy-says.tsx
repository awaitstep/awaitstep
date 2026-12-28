import type { ReactNode } from 'react'
import type { Mood } from '../assistant/character'
import { Character } from '../assistant/character'
import { cn } from '../../lib/utils'

interface SteppySaysProps {
  mood: Mood
  /** Steppy stands beside its newest message only. */
  newest: boolean
  className?: string
  children: ReactNode
}

/** One of Steppy's messages in the welcome. */
export function SteppySays({ mood, newest, className, children }: SteppySaysProps) {
  return (
    <div className={cn('flex items-end gap-3', className)}>
      <span className="relative size-11 shrink-0">
        {newest && (
          <span className="steppy-hop absolute -bottom-1.5 -left-1">
            <Character mood={mood} looks className="size-13" />
          </span>
        )}
      </span>
      <div className="steppy-bubble min-w-0 rounded-2xl rounded-bl-sm bg-muted px-4 py-3.5 text-sm leading-relaxed">
        {children}
      </div>
    </div>
  )
}
