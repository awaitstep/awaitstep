import { useId } from 'react'
import { FileCode2, Workflow } from 'lucide-react'
import { cn } from '../../lib/utils'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../ui/tooltip'

export type EditorView = 'canvas' | 'code'

interface ViewSwitchProps {
  /** The view on screen; its segment is the pressed one. */
  current: EditorView
  onSelect: (view: EditorView) => void
  /** Why the other view can't be opened now. */
  offReason?: string
}

const SEGMENTS: { view: EditorView; label: string; Icon: typeof Workflow }[] = [
  { view: 'canvas', label: 'Canvas', Icon: Workflow },
  { view: 'code', label: 'Code', Icon: FileCode2 },
]

/**
 * Canvas | Code, the same control on both sides so you always see which one
 * you are on. Picking the current segment does nothing; picking the other one
 * goes through the usual unsaved-changes check. Its names show when the bar
 * (its container) has room for them, icons alone otherwise.
 */
export function ViewSwitch({ current, onSelect, offReason }: ViewSwitchProps) {
  const reasonId = useId()
  return (
    <TooltipProvider delayDuration={300}>
      <div
        role="group"
        aria-label="View"
        className="flex h-8 shrink-0 items-stretch gap-0.5 rounded-lg border border-border bg-background p-0.5"
      >
        {SEGMENTS.map(({ view, label, Icon }) => {
          const active = view === current
          const off = !active && !!offReason
          function handleClick() {
            if (!active && !offReason) onSelect(view)
          }
          const segment = (
            <button
              key={view}
              type="button"
              aria-pressed={active}
              aria-label={label}
              aria-disabled={off || undefined}
              aria-describedby={off ? reasonId : undefined}
              onClick={handleClick}
              className={cn(
                'inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[640px]:min-w-[88px]',
                active
                  ? 'cursor-default bg-muted font-semibold text-foreground shadow-sm ring-1 ring-inset ring-border'
                  : off
                    ? 'cursor-not-allowed font-medium text-muted-foreground/50'
                    : 'font-medium text-muted-foreground hover:bg-muted/40 hover:text-foreground',
              )}
            >
              <Icon aria-hidden="true" className={cn('size-4', active && 'text-primary-ink')} />
              <span className="hidden @[640px]:inline">{label}</span>
            </button>
          )
          // The view on screen says so by itself.
          if (active) return segment
          return (
            <Tooltip key={view}>
              <TooltipTrigger asChild>{segment}</TooltipTrigger>
              <TooltipContent side="bottom">{offReason ?? `Switch to ${label}`}</TooltipContent>
            </Tooltip>
          )
        })}
        {offReason && (
          <span id={reasonId} className="sr-only">
            {offReason}
          </span>
        )}
      </div>
    </TooltipProvider>
  )
}
