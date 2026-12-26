import type { StepGroup, StepItem } from '../../../lib/run-step-list'
import { iterationName } from '../../../lib/run-step-list'
import { formatDurationMs } from '../../../lib/time'
import { cn } from '../../../lib/utils'
import { STATE_CHIP } from '../run-step-panel'
import { OpenedStep } from '../opened-step'
import { RowChevron } from './run-section'
import { ACCENT, Bar, StateMark, stepRowDomId } from './step-rows'

const ROW =
  'flex min-h-11 w-full items-center gap-2 py-1 pr-3 text-left sm:min-h-[54px] sm:gap-3 sm:py-2 sm:pr-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
const NAME = 'flex min-w-0 flex-1 flex-col sm:w-[210px] sm:flex-none'
const TOOK = 'w-[62px] shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground'

interface StepLineProps {
  workflowId: string
  runId: string
  item: StepItem
  spanMs: number
  open: boolean
  onToggle: (item: StepItem) => void
  /** One of a node's repeated steps: its row says which. */
  repeat?: boolean
  /** Under its group's row. */
  nested?: boolean
}

/** A step as the run page lists it; its output opens under it. */
export function StepLine({
  workflowId,
  runId,
  item,
  spanMs,
  open,
  onToggle,
  repeat = false,
  nested = false,
}: StepLineProps) {
  const { row, state } = item
  const { label: stateName } = STATE_CHIP[state]
  const sub = stepSub(item, repeat)

  function handleClick() {
    onToggle(item)
  }

  return (
    <li
      id={stepRowDomId(item.id)}
      className={cn(
        'border-b border-border/50 last:border-b-0',
        open && cn('bg-accent/50', ACCENT[state]),
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={handleClick}
        className={cn(ROW, nested ? 'pl-7 sm:pl-10' : 'pl-3 sm:pl-4')}
      >
        <RowChevron open={open} />
        <StateMark state={state} />
        <span className={NAME}>
          <span className="truncate text-sm font-medium text-foreground">
            {item.name}
            <span className="sr-only">, {stateName}</span>
          </span>
          {sub && <span className="truncate text-xs text-muted-foreground">{sub}</span>}
        </span>
        <Bar
          state={state}
          startOffsetMs={row.startOffsetMs}
          durationMs={row.durationMs}
          spanMs={spanMs}
          className="hidden sm:block"
        />
        <span className="flex justify-end sm:w-11">
          {row.attemptCount > 1 && (
            <span className="shrink-0 rounded-full bg-status-warning/15 px-1.5 py-0.5 text-2xs font-medium text-status-warning">
              ×{row.attemptCount}
            </span>
          )}
        </span>
        <span className={TOOK}>{formatDurationMs(row.durationMs)}</span>
      </button>
      {open && <OpenedStep workflowId={workflowId} runId={runId} item={item} nested={nested} />}
    </li>
  )
}

/** Which iteration it is, what it is when not a step of its own, and a state its mark alone may not tell. */
function stepSub(item: StepItem, repeat: boolean): string {
  const parts: string[] = []
  if (repeat) parts.push(iterationName(item.label) ?? item.label)
  if (item.step.kind === 'inline') parts.push('Inline')
  if (item.step.kind === 'block') parts.push('Block')
  if (item.state !== 'done' && item.state !== 'failed') parts.push(STATE_CHIP[item.state].label)
  return parts.join(' · ')
}

interface GroupLineProps {
  group: StepGroup
  spanMs: number
  open: boolean
  onToggle: (group: StepGroup) => void
}

/** A node's repeated steps as one row; its own rows follow it while it is open. */
export function GroupLine({ group, spanMs, open, onToggle }: GroupLineProps) {
  function handleClick() {
    onToggle(group)
  }

  return (
    <li className="border-b border-border/50">
      <button
        type="button"
        aria-expanded={open}
        onClick={handleClick}
        className={cn(ROW, 'pl-3 sm:pl-4')}
      >
        <RowChevron open={open} />
        <StateMark state={group.state} />
        <span className={NAME}>
          <span className="truncate text-sm font-medium text-foreground">
            {group.name}
            <span className="sr-only">, {STATE_CHIP[group.state].label}</span>
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {group.inLoop ? 'Loop' : group.meta}
          </span>
        </span>
        <Bar
          state={group.state}
          startOffsetMs={group.startOffsetMs}
          durationMs={group.durationMs}
          spanMs={spanMs}
          className="hidden sm:block"
        />
        <span className="flex justify-end sm:w-11">
          <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
            ×{group.items.length}
          </span>
        </span>
        <span className={TOOK}>{formatDurationMs(group.durationMs)}</span>
      </button>
    </li>
  )
}
