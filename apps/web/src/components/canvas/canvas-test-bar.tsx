import { useId } from 'react'
import { Play } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'
import type { TopBarToggle } from '../workflows/unified-top-bar'

interface CanvasTestBarProps {
  testRun: TopBarToggle
  empty: boolean
}

/** Test workflow, floating at the bottom centre in the look of the controls either side of it. */
export function CanvasTestBar({ testRun, empty }: CanvasTestBarProps) {
  const reasonId = useId()
  const reason = empty ? 'Add a step first' : testRun.title
  const off = empty || !!testRun.disabled

  function handleTest() {
    if (!off) testRun.onClick()
  }

  const button = (
    <Button
      type="button"
      variant="ghost"
      onClick={handleTest}
      aria-pressed={testRun.pressed || undefined}
      aria-disabled={off || undefined}
      aria-describedby={off ? reasonId : undefined}
      className={cn(
        'h-9 gap-2 rounded-[10px] border border-border bg-card px-3.5 text-xs font-medium text-foreground shadow-lg hover:bg-muted [&_svg]:size-4',
        off &&
          'cursor-not-allowed text-muted-foreground/50 hover:bg-card hover:text-muted-foreground/50',
      )}
    >
      <Play aria-hidden="true" />
      {testRun.label}
    </Button>
  )
  if (!off) return button

  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="top">{reason}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </TooltipProvider>
  )
}
