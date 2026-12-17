import { useId, type MouseEvent } from 'react'
import { cn } from '../../lib/utils'
import { Button, type ButtonProps } from './button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip'

interface GuardedButtonProps extends ButtonProps {
  /** Why the button does nothing right now. Unset, it is a plain button. */
  offReason?: string | null
}

function stop(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
}

/**
 * A button that says why it is off. A plain `disabled` button takes no hover
 * or focus, so its reason could never be shown; this one stays focusable,
 * ignores clicks and shows the reason in a tooltip on hover and focus.
 */
export function GuardedButton({ offReason, className, onClick, ...props }: GuardedButtonProps) {
  const reasonId = useId()
  if (!offReason) return <Button className={className} onClick={onClick} {...props} />

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            {...props}
            aria-disabled="true"
            aria-describedby={reasonId}
            onClickCapture={stop}
            className={cn('cursor-not-allowed opacity-50', className)}
          />
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-xs">
          {offReason}
        </TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {offReason}
      </span>
    </TooltipProvider>
  )
}
