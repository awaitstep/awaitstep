import { isTerminalRunStatus } from '../../lib/run-steps'
import type { RunSteps } from '../../hooks/use-run-steps'
import { GroupLine, StepLine } from './parts/step-line'

const READ_FAILED = 'Couldn’t load this run. Reload to try again.'

export interface RunTimelineProps {
  workflowId: string
  runId: string
  runStatus: string
  steps: RunSteps
  spanMs: number
  loaded: boolean
  /** The run couldn't be read: what is shown is what was last saved. */
  readFailed: boolean
}

/** Every step on one time axis; a row opens to its output. */
export function RunTimeline({
  workflowId,
  runId,
  runStatus,
  steps,
  spanMs,
  loaded,
  readFailed,
}: RunTimelineProps) {
  let empty: string | null = null
  if (!loaded) empty = 'Loading steps…'
  else if (steps.count === 0 && readFailed) empty = READ_FAILED
  else if (steps.count === 0) {
    empty = isTerminalRunStatus(runStatus)
      ? 'No steps were recorded.'
      : 'No steps yet. They appear as the run reports them.'
  } else if (steps.lines.length === 0) empty = 'No failed steps.'

  if (empty) {
    return <p className="px-3 py-4 sm:px-4 sm:py-6 text-sm text-muted-foreground">{empty}</p>
  }
  return (
    <>
      {readFailed && (
        <p className="border-b border-border px-3 py-2 sm:px-4 sm:py-2.5 text-xs text-muted-foreground">
          {READ_FAILED}
        </p>
      )}
      {/* Positioned, so the rows’ hidden state words scroll with them instead of stretching the page. */}
      <ul className="relative max-h-[720px] overflow-y-auto">
        {steps.lines.map((line) =>
          line.kind === 'group' ? (
            <GroupLine
              key={line.group.id}
              group={line.group}
              spanMs={spanMs}
              open={line.open}
              onToggle={steps.toggleGroup}
            />
          ) : (
            <StepLine
              key={line.item.id}
              workflowId={workflowId}
              runId={runId}
              item={line.item}
              spanMs={spanMs}
              open={line.item.id === steps.openStep?.id}
              onToggle={steps.toggleStep}
              repeat={line.repeat}
              nested={line.nested}
            />
          ),
        )}
      </ul>
    </>
  )
}
