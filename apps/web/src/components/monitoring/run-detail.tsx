import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { flatSteps, focusStep, runWhereabouts } from '../../lib/run-step-list'
import type { HeldRunPage } from '../../lib/run-page-cache'
import { isTerminalRunStatus } from '../../lib/run-steps'
import { useRunRecord } from '../../hooks/use-run-record'
import { useRunTelemetry } from '../../hooks/use-run-telemetry'
import { RunBand } from './run-band'
import { RunHead } from './run-head'
import { RunPathCard } from './run-path-card'
import { RunStepPanel } from './run-step-panel'
import { RunStepsCard } from './run-steps-card'
import { RunResult } from './run-result'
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
  const [picked, setPicked] = useState<string | undefined>(undefined)

  const items = flatSteps(telemetry.entries)
  const focus = focusStep(items, run.status)
  // Until someone picks one, the panel follows where the run is.
  const selected = items.find((i) => i.id === picked) ?? focus
  const whereabouts = runWhereabouts(items, run.status)

  return (
    <div className="flex flex-col gap-[18px]">
      <RunHead slugs={slugs} workflowId={workflowId} run={run} />
      <RunBand workflowId={workflowId} run={run} whereabouts={whereabouts} />
      <div className="grid items-stretch gap-[18px] lg:grid-cols-[1.15fr_1fr]">
        <RunPathCard
          workflowId={workflowId}
          ir={telemetry.ir}
          nodes={page.graph?.nodes}
          nodeStatuses={telemetry.nodeStatuses}
          whereabouts={whereabouts}
        />
        <div className="flex min-w-0 flex-col gap-[18px]">
          <RunStepsCard
            entries={telemetry.entries}
            spanMs={telemetry.spanMs}
            loaded={telemetry.stepsLoaded}
            readFailed={readFailed}
            behind={Boolean(page.steps?.behind)}
            runStatus={run.status}
            selectedId={selected?.id}
            onSelect={setPicked}
            focus={focus}
          />
          {items.length > 0 && (
            <RunStepPanel workflowId={workflowId} runId={run.id} item={selected} />
          )}
          <RunResult run={run} explained={items.some((i) => i.state === 'failed')} />
        </div>
      </div>
    </div>
  )
}
