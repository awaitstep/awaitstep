import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { flatSteps, focusStep, runWhereabouts, type StepItem } from '../../lib/run-step-list'
import type { HeldRunPage } from '../../lib/run-page-cache'
import { isTerminalRunStatus } from '../../lib/run-steps'
import { useRunSteps } from '../../hooks/use-run-steps'
import { useRunRecord } from '../../hooks/use-run-record'
import { useRunTelemetry } from '../../hooks/use-run-telemetry'
import { RunBand } from './run-band'
import { RunHead } from './run-head'
import { RunCanvasSection } from './run-canvas-section'
import { RunErrorBlock } from './run-error-block'
import { RunOutputSection } from './run-output-section'
import { RunStepsSection } from './run-steps-section'
import { RunCard } from './parts/run-card'
import { CallView } from './call-view'
import { itemPageKey } from '../../lib/workflows/item-page-cache'

interface RunDetailProps {
  slugs: WorkspaceSlugs
  runId: string
  workflowId: string
}

/** One run's page (26a–26c), under its workflow; the frame's breadcrumb names the workflow. */
export function RunDetail({ slugs, runId, workflowId }: RunDetailProps) {
  const queryClient = useQueryClient()
  const prevStatus = useRef<string | null>(null)

  const { page, isLoading, readFailed } = useRunRecord(workflowId, runId)
  const run = page?.run

  // Refresh run lists once this run transitions into a terminal state.
  useEffect(() => {
    if (!run) return
    const wasActive = prevStatus.current && !isTerminalRunStatus(prevStatus.current)
    if (wasActive && isTerminalRunStatus(run.status)) {
      queryClient.invalidateQueries({ queryKey: itemPageKey(workflowId) })
    }
    prevStatus.current = run.status
  }, [run, queryClient, workflowId])

  if (isLoading) {
    return (
      <div className="mt-12 flex justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground/60" />
      </div>
    )
  }
  if (!page || !run) {
    return <div className="mt-12 text-center text-sm text-muted-foreground">Run not found</div>
  }
  if (run.isCall) {
    return <CallView slugs={slugs} workflowId={workflowId} run={run} />
  }
  // Keyed by run: Run again opens another, which starts with its own selection.
  return (
    <RunView
      key={run.id}
      slugs={slugs}
      workflowId={workflowId}
      page={page}
      readFailed={readFailed}
    />
  )
}

function RunView({
  slugs,
  workflowId,
  page,
  readFailed,
}: {
  slugs: WorkspaceSlugs
  workflowId: string
  page: HeldRunPage
  readFailed: boolean
}) {
  const { run } = page
  const telemetry = useRunTelemetry(workflowId, page)
  const steps = useRunSteps(telemetry.entries, run.status)
  const [open, setOpen] = useState({ steps: true, canvas: false, output: false })
  // A node with no step of its own to open (a branch, one never reached) is only selected.
  const [pickedNode, setPickedNode] = useState<string | undefined>(undefined)

  const items = flatSteps(telemetry.entries)
  const whereabouts = runWhereabouts(items, run.status)
  // A failed step already shows why the run stopped.
  const unexplained = run.error && !items.some((i) => i.state === 'failed') ? run.error : null

  function handleToggleSteps() {
    setOpen((was) => ({ ...was, steps: !was.steps }))
  }

  function handleToggleCanvas() {
    setOpen((was) => ({ ...was, canvas: !was.canvas }))
  }

  function handleToggleOutput() {
    setOpen((was) => ({ ...was, output: !was.output }))
  }

  function handleToggleStep(item: StepItem) {
    setPickedNode(undefined)
    steps.toggleStep(item)
  }

  function handleShowCurrent() {
    setPickedNode(undefined)
    steps.showCurrent()
  }

  function handlePickNode(nodeId: string) {
    setPickedNode(nodeId)
    const step = focusStep(
      items.filter((i) => i.row.nodeId === nodeId),
      run.status,
    )
    if (!step) return
    setOpen((was) => ({ ...was, steps: true }))
    steps.show(step)
  }

  return (
    <div className="flex flex-col gap-3 sm:gap-[18px]">
      <RunHead slugs={slugs} workflowId={workflowId} run={run} />
      <RunBand workflowId={workflowId} run={run} whereabouts={whereabouts} />
      {unexplained && (
        <RunCard title="Why it stopped">
          <div className="px-4 py-3.5">
            <RunErrorBlock error={unexplained} />
          </div>
        </RunCard>
      )}
      <RunStepsSection
        workflowId={workflowId}
        runId={run.id}
        runStatus={run.status}
        steps={{ ...steps, toggleStep: handleToggleStep, showCurrent: handleShowCurrent }}
        spanMs={telemetry.spanMs}
        loaded={telemetry.stepsLoaded}
        readFailed={readFailed}
        open={open.steps}
        onToggle={handleToggleSteps}
      />
      <RunCanvasSection
        workflowId={workflowId}
        ir={telemetry.ir}
        nodes={page.graph?.nodes}
        nodeStatuses={telemetry.nodeStatuses}
        selectedId={pickedNode ?? steps.openStep?.row.nodeId ?? undefined}
        onPickNode={handlePickNode}
        open={open.canvas}
        onToggle={handleToggleCanvas}
      />
      <RunOutputSection run={run} open={open.output} onToggle={handleToggleOutput} />
    </div>
  )
}
