import { useQuery } from '@tanstack/react-query'
import type { RunStep, RunStepExtras } from '../../lib/api-client'
import type { StepItem } from '../../lib/run-step-list'
import { cn } from '../../lib/utils'
import { useApi } from '../../contexts/api-client-context'
import { CopyIconButton } from '../ui/copy-icon-button'
import { AttemptList, outputText } from './run-step-panel'
import { stepErrorLine } from './parts/step-rows'

/** A step's output can be read a moment older than its row: it is read again, this many times in all. */
const EXTRAS_READS = 4
const EXTRAS_RETRY_MS = 3_000

/** The step has ended, but its output and tries are from before it did. */
function extrasBehind(step: Pick<RunStep, 'endedAt'>, extras: RunStepExtras | undefined): boolean {
  const lastTry = extras?.attempts.at(-1)
  return Boolean(step.endedAt && lastTry && !lastTry.end)
}

interface OpenedStepProps {
  workflowId: string
  runId: string
  item: StepItem
  nested: boolean
}

/** What an opened row shows: the step's output, or its error in its place, and its tries. */
export function OpenedStep({ workflowId, runId, item, nested }: OpenedStepProps) {
  const api = useApi()
  const { step } = item
  const { data: extras, isError } = useQuery({
    // A step's output and tries change only as it moves; what moves of it keys them.
    queryKey: [
      'run-page-step',
      workflowId,
      runId,
      step.id,
      step.status,
      step.attemptCount,
      step.startedAt,
      step.endedAt,
      step.error,
    ],
    queryFn: () => api.getRunPageStep(workflowId, runId, step.id),
    staleTime: Infinity,
    refetchInterval: ({ state }) =>
      extrasBehind(step, state.data) && state.dataUpdateCount < EXTRAS_READS
        ? EXTRAS_RETRY_MS
        : false,
  })
  const failed = item.state === 'failed' || item.state === 'timedOut'

  return (
    <div
      className={cn(
        'flex flex-col gap-2.5 px-3 pb-3 pt-0.5 sm:gap-3.5 sm:pb-4 sm:pr-4 sm:pt-1',
        nested ? 'sm:pl-[98px]' : 'sm:pl-[74px]',
      )}
    >
      {failed && step.error ? (
        <StepText label="Error" text={stepErrorLine(step.error)} error />
      ) : (
        <StepOutput item={item} extras={extras} unread={isError} />
      )}
      {item.state === 'timedOut' && (
        <p className="text-sm leading-relaxed text-muted-foreground">
          No event arrived inside the timeout, so the run took the onTimeout path.
        </p>
      )}
      <AttemptList item={item} attempts={extras?.attempts} withErrors />
    </div>
  )
}

function StepOutput({
  item,
  extras,
  unread,
}: {
  item: StepItem
  extras: RunStepExtras | undefined
  unread: boolean
}) {
  if (unread) return <Note error>Couldn’t load the output.</Note>
  if (!extras) return <Note>Loading…</Note>
  const text = outputText(extras)
  if (text !== null) {
    return (
      <StepText label="Output" text={text} note={extras.outputTruncated ? 'Cut at 64 KB.' : null} />
    )
  }
  const { kind } = item.step
  // The run reports that these ran, never what came of them.
  if (kind === 'inline' || kind === 'block') return <Note>This step’s output isn’t recorded.</Note>
  if (item.state === 'interrupted')
    return <Note>The step stopped before it returned anything.</Note>
  if (item.state !== 'done' && item.state !== 'failed') return <Note>No output yet.</Note>
  return <Note>Nothing was returned.</Note>
}

function Note({ error = false, children }: { error?: boolean; children: string }) {
  return (
    <p className={cn('text-sm', error ? 'text-status-error' : 'text-muted-foreground')}>
      {children}
    </p>
  )
}

function StepText({
  label,
  text,
  note,
  error = false,
}: {
  label: string
  text: string
  note?: string | null
  error?: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        <CopyIconButton value={text} label={label} />
      </div>
      <pre
        tabIndex={0}
        aria-label={label}
        className={cn(
          'max-h-[320px] overflow-auto rounded border bg-background p-2.5 font-mono text-xs leading-relaxed sm:p-3 sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          error
            ? 'whitespace-pre-wrap border-status-error/25 text-status-error'
            : 'border-border text-foreground/80',
        )}
      >
        {text}
      </pre>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </div>
  )
}
