import { useId, type ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'

/** Marks a canvas button, so a panel it opened can hand focus back to it. */
export const CANVAS_ACTION_ATTRIBUTE = 'data-canvas-action'

/** Focus goes back to the canvas button a panel or dialog was opened from. */
export function focusCanvasAction(id: string) {
  document.querySelector<HTMLElement>(`[${CANVAS_ACTION_ATTRIBUTE}="${id}"]`)?.focus()
}

interface CanvasToolButtonProps {
  id: string
  icon: ReactNode
  /** The word under the icon. */
  label: string
  /** What pressing does, or why it is off. */
  tooltip?: string
  /** A small number on the icon. */
  count?: number
  pressed?: boolean
  /** Holds something typed and not saved: a dot on the icon. */
  unsaved?: boolean
  /** Refused, but still focusable, so its tooltip can say why. */
  off?: boolean
  onClick: () => void
}

/** One labelled button in the canvas's tool bar. Needs a `TooltipProvider` above it. */
export function CanvasToolButton({
  id,
  icon,
  label,
  tooltip,
  count = 0,
  pressed,
  unsaved = false,
  off,
  onClick,
}: CanvasToolButtonProps) {
  const reasonId = useId()

  function handleClick() {
    if (!off) onClick()
  }

  const button = (
    <Button
      type="button"
      variant="ghost"
      onClick={handleClick}
      aria-label={unsaved ? `${label} (unsaved)` : count > 0 ? `${label} (${count})` : label}
      aria-pressed={pressed}
      aria-disabled={off || undefined}
      aria-describedby={off && tooltip ? reasonId : undefined}
      {...{ [CANVAS_ACTION_ATTRIBUTE]: id }}
      className={cn(
        'h-11 w-[60px] flex-col gap-1 rounded-md px-0 text-[11px] font-medium leading-none text-foreground [&_svg]:size-4',
        pressed && 'bg-muted',
        off && 'cursor-not-allowed opacity-45 hover:bg-transparent',
      )}
    >
      <span className="relative">
        {icon}
        {unsaved && (
          <span className="absolute -right-1.5 -top-1 size-2 rounded-full bg-status-warning" />
        )}
        {count > 0 && (
          <span className="absolute -right-2.5 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-foreground px-1 text-[10px] font-semibold tabular-nums text-background">
            {count}
          </span>
        )}
      </span>
      {label}
    </Button>
  )
  if (!tooltip) return button
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent side="left">{tooltip}</TooltipContent>
      {off && (
        <span id={reasonId} className="sr-only">
          {tooltip}
        </span>
      )}
    </Tooltip>
  )
}
