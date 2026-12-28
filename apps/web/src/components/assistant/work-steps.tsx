import { ChevronRight } from 'lucide-react'
import type { AssistantStep } from '@awaitstep/ir'
import { useTurnSteps } from '../../data/dashboard/assistant-chats'
import { failureLine } from '../../lib/action-toast'
import { stepLines, workedLine } from '../../lib/assistant/words'
import { cn } from '../../lib/utils'

function StepList({ steps }: { steps: readonly AssistantStep[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
      {stepLines(steps).map((line, i) => (
        <li key={i} className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {line}
        </li>
      ))}
    </ul>
  )
}

function Chevron({ open }: { open: boolean }) {
  return (
    <ChevronRight
      className={cn(
        'size-4 shrink-0 text-muted-foreground transition-transform',
        open && 'rotate-90',
      )}
      aria-hidden="true"
    />
  )
}

function Dots() {
  return (
    <span className="flex shrink-0 items-center gap-1" aria-hidden="true">
      {[-300, -150, 0].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-[working-dot_1.2s_ease-in-out_infinite] rounded-full bg-primary-ink"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </span>
  )
}

interface OpenProps {
  open: boolean
  onToggle: () => void
}

const TOGGLE =
  'flex max-w-full items-center gap-2 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** While it works: what it does now, and behind it all it did so far. */
export function WorkBubble({
  line,
  steps = [],
  open = false,
  onToggle,
}: Partial<OpenProps> & { line: string; steps?: readonly AssistantStep[] }) {
  const now = (
    <>
      <Dots />
      <span role="status" className="min-w-0 truncate">
        {line}
      </span>
    </>
  )
  return (
    <div className="flex max-w-[85%] flex-col gap-2 self-start rounded-lg border border-border bg-background px-3 py-2 text-sm">
      {onToggle && steps.length > 0 ? (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          title={open ? 'Hide details' : 'Show details'}
          className={TOGGLE}
        >
          {now}
          <Chevron open={open} />
        </button>
      ) : (
        <span className="flex items-center gap-2">{now}</span>
      )}
      {open && steps.length > 0 && <StepList steps={steps} />}
    </div>
  )
}

/** Once it is done: how long it took, and what it did behind it. */
export function WorkedFor({
  org,
  turnId,
  seconds,
  open,
  onToggle,
}: OpenProps & { org: string; turnId: string; seconds: number }) {
  const { data, error } = useTurnSteps(org, turnId, open)
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={open ? 'Hide details' : 'Show details'}
        className={cn(TOGGLE, 'self-start hover:text-foreground')}
      >
        {workedLine(seconds)}
        <Chevron open={open} />
      </button>
      {open && data && <StepList steps={data} />}
      {open && error && (
        <p role="alert" className="text-xs">
          {failureLine(error, 'Couldn’t load the details. Try again in a moment.')}
        </p>
      )}
    </div>
  )
}
