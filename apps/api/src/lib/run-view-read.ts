import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import type { DatabaseAdapter, RunSyncTarget } from '@awaitstep/db'
import { liveStepsOf, type LiveSteps } from './live-steps.js'
import { resolveProvider } from './provider-resolver.js'
import { runRecordView, runStepsView, type RunView } from './run-view.js'
import { coalescedMembers, parseStepManifest } from './step-manifest.js'

/**
 * A run as its page shows it, for a read of it just made: its record as that
 * read left it, and its steps, from the read itself where the provider's are
 * live (no second read of the provider), else as stored. Null when the run is
 * gone.
 */
export async function runView(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
  target: RunSyncTarget | undefined,
  detail: WorkflowRunDetail | null,
  provider?: Pick<WorkflowProvider, 'liveSteps'>,
): Promise<RunView | null> {
  const live = liveStepsFrom(target, detail, provider)
  const [record, steps] = await Promise.all([
    db.getRunDetail(runId, workflowId),
    live ?? storedSteps(db, runId, workflowId),
  ])
  if (!record) return null
  return { record: runRecordView(record), steps: runStepsView(steps) }
}

function liveStepsFrom(
  target: RunSyncTarget | undefined,
  detail: WorkflowRunDetail | null,
  provider?: Pick<WorkflowProvider, 'liveSteps'>,
): LiveSteps | null {
  if (!target?.connection) return null
  const { liveSteps } = provider ?? resolveProvider(target.connection.provider)
  return liveSteps ? liveStepsOf(liveSteps, target.entry, detail ?? 'gone') : null
}

/** A run's stored steps, and the nodes merged into others, as `GET …/steps` answers them. */
export async function storedSteps(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
): Promise<LiveSteps> {
  const { steps, configSnapshot } = await db.listRunSteps(runId, workflowId)
  return { data: steps, coalescedInto: coalescedMembers(parseStepManifest(configSnapshot)) }
}
