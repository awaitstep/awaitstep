import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { CANVAS_ACTION_ATTRIBUTE } from './canvas-tool-button'

/** The canvas controls' own distance from its edges, kept by their tooltips too. */
const EDGE_PX = 16

/** A joined row of icon buttons along the bottom of the canvas. */
export function ControlGroup({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center rounded-[10px] border border-border bg-card shadow-lg [&>button:first-child]:rounded-l-[9px] [&>button:last-child]:rounded-r-[9px]">
      {children}
    </div>
  )
}

interface ControlButtonProps {
  /** Names the button for `focusCanvasAction`. */
  id?: string
  label: string
  /** The tooltip, when it says more than the name: what pressing does, or why it is off. */
  tip?: string
  off?: boolean
  pressed?: boolean
  onClick: () => void
  children: ReactNode
}

/** One icon in a `ControlGroup`, named by its tooltip. Needs a `TooltipProvider` above it. */
export function ControlButton({
  id,
  label,
  tip = label,
  off,
  pressed,
  onClick,
  children,
}: ControlButtonProps) {
  function handleClick() {
    if (!off) onClick()
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-pressed={pressed}
          aria-disabled={off || undefined}
          onClick={handleClick}
          {...(id && { [CANVAS_ACTION_ATTRIBUTE]: id })}
          className={cn(
            'size-[34px] rounded-none focus-visible:rounded-[9px] focus-visible:ring-inset text-foreground/80 [&_svg]:size-4',
            pressed && 'bg-muted text-foreground',
            off && 'cursor-not-allowed text-muted-foreground/50 hover:bg-transparent',
          )}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top" collisionPadding={EDGE_PX}>
        {tip}
      </TooltipContent>
    </Tooltip>
  )
}
