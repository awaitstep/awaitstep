import { LocateFixed } from 'lucide-react'
import { isTerminalRunStatus } from '../../lib/run-steps'
import type { RunSteps, StepFilter } from '../../hooks/use-run-steps'
import { SegmentedFilter } from '../ui/segmented-filter'
import { Button } from '../ui/button'
import { RunSection } from './parts/run-section'
import { GroupLine, StepLine } from './parts/step-line'

const READ_FAILED = 'Couldn’t load this run. Reload to try again.'

interface RunStepsSectionProps {
  workflowId: string
  runId: string
  runStatus: string
  steps: RunSteps
  spanMs: number
  loaded: boolean
  /** The run couldn't be read: what is shown is what was last saved. */
  readFailed: boolean
  open: boolean
  onToggle: () => void
}

/** Every step on one time axis, at the page's full width; a row opens to its output. */
export function RunStepsSection({
  workflowId,
  runId,
  runStatus,
  steps,
  spanMs,
  loaded,
  readFailed,
  open,
  onToggle,
}: RunStepsSectionProps) {
  const live = !isTerminalRunStatus(runStatus)

  const actions = steps.long ? (
    <>
      {live && steps.current && (
        <Button variant="ghost" size="sm" className="relative" onClick={steps.showCurrent}>
          <LocateFixed aria-hidden="true" className="sm:hidden" />
          <span className="max-sm:sr-only">Jump to current</span>
        </Button>
      )}
      <SegmentedFilter<StepFilter>
        label="Filter steps"
        options={[
          { id: 'all', label: 'All' },
          { id: 'failed', label: 'Failed', count: steps.failedCount, tone: 'danger' },
        ]}
        value={steps.filter}
        onChange={steps.setFilter}
      />
    </>
  ) : null

  let empty: string | null = null
  if (!loaded) empty = 'Loading steps…'
  else if (steps.count === 0 && readFailed) empty = READ_FAILED
  else if (steps.count === 0) {
    empty = live ? 'No steps yet. They appear as the run reports them.' : 'No steps were recorded.'
  } else if (steps.lines.length === 0) empty = 'No failed steps.'

  return (
    <RunSection
      title="Steps"
      meta={loaded ? steps.meta : undefined}
      actions={actions}
      open={open}
      onToggle={onToggle}
    >
      {empty ? (
        <p className="px-3 py-4 sm:px-4 sm:py-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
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
      )}
    </RunSection>
  )
}
