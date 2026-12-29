import { createContext, useContext, type ReactNode } from 'react'
import type { AnswerMood } from '../../lib/assistant/mood'
import { cn } from '../../lib/utils'
import { Character } from './character'

const InAnswer = createContext(false)

/** Whether the Assistant stands beside this already. */
export function useInAnswer(): boolean {
  return useContext(InAnswer)
}

interface AnswerRowProps {
  mood: AnswerMood
  /** An older answer: it doesn't move. */
  still?: boolean
  /** It begins with the bubble, whose first line is lower. */
  bubble?: boolean
  children: ReactNode
}

/** An answer, with the Assistant beside its first line. Nothing at all while there is nothing in it. */
export function AnswerRow({ mood, still, bubble = false, children }: AnswerRowProps) {
  return (
    <div className="flex items-start gap-2.5 has-[>[data-answer]:empty]:hidden">
      <Character
        mood={mood}
        still={still}
        className={cn('size-8.5', bubble ? 'mt-0.5' : '-mt-1.5')}
      />
      <div data-answer className="flex min-w-0 flex-1 flex-col gap-4">
        <InAnswer value={true}>{children}</InAnswer>
      </div>
    </div>
  )
}
