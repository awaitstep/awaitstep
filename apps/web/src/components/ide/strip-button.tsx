import type { MouseEvent, ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'

/** One icon on a folded side bar, named by its tooltip. */
export function StripButton({
  label,
  tip = label,
  current = false,
  off = false,
  className,
  onClick,
  children,
  ...rest
}: {
  label: string
  /** The tooltip, when it says more than the name. */
  tip?: string
  current?: boolean
  /** Refused, but still focusable, so its tooltip can say why. */
  off?: boolean
  className?: string
  onClick: (event: MouseEvent<HTMLButtonElement>) => void
  children: ReactNode
}) {
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (!off) onClick(event)
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleClick}
          aria-label={label}
          aria-current={current || undefined}
          aria-disabled={off || undefined}
          className={cn(
            'size-9 shrink-0 text-muted-foreground',
            current && 'ring-1 ring-inset ring-primary-ink',
            off && 'cursor-not-allowed opacity-45 hover:bg-transparent',
            className,
          )}
          {...rest}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{tip}</TooltipContent>
    </Tooltip>
  )
}
