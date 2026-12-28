import type { AnimationEvent, ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Character, type Mood } from './character'

import type { Motion } from './panel-motion'

interface AssistantButtonProps {
  /** Where on the page it sits. */
  className: string
  motion: Motion
  mood: Mood
  onOpen: () => void
  /** It is about to be pressed. */
  onNear?: () => void
  /** It has gone, as the chat opened. */
  onGone: () => void
  /** What it says. */
  children?: ReactNode
}

/** The Assistant's round button: its character. */
export function AssistantButton({
  className,
  motion,
  mood,
  onOpen,
  onNear,
  onGone,
  children,
}: AssistantButtonProps) {
  const going = motion === 'opening'

  // What moves inside it ends here too.
  function handleMoved(event: AnimationEvent) {
    if (event.target === event.currentTarget && going) onGone()
  }

  return (
    <div
      inert={going}
      onAnimationEnd={handleMoved}
      className={cn(
        className,
        going && 'animate-out duration-150 fade-out-0 zoom-out-75 fill-mode-forwards',
        motion === 'closed' && 'animate-in duration-150 fade-in-0 zoom-in-75',
      )}
    >
      {children}
      <Button
        type="button"
        variant="ghost"
        data-assistant-button=""
        size="icon"
        onClick={onOpen}
        onPointerEnter={onNear}
        onFocus={onNear}
        // Closing gives the focus back to what opened it.
        autoFocus={motion === 'closed'}
        aria-label="Ask Steppy"
        title="Ask Steppy"
        className="size-16 rounded-full drop-shadow-lg transition-transform hover:-rotate-3 hover:scale-108 hover:bg-transparent motion-reduce:transform-none md:size-19 [&_svg]:size-full"
      >
        <Character mood={mood} looks className="size-full" />
      </Button>
    </div>
  )
}
