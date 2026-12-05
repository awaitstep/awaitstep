import type { DatabaseAdapter, RunStepExtras, RunStepListRow } from '@awaitstep/db'
import {
  runRecordView,
  runStepsView,
  type RunStepsView,
  type RunView,
  type StoredSteps,
} from './run-view.js'

/**
 * A run as its page shows it: its record and its stored steps in one
 * statement. Null when the run isn't that workflow's.
 */
export async function runView(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
): Promise<RunView | null> {
  const found = await db.getRunStateWithSteps(runId, workflowId)
  return (
    found && {
      record: runRecordView(found.record),
      steps: runStepsView({ data: found.steps ?? [] }),
    }
  )
}

/** A run's stored steps as its page lists them. */
export async function runPageSteps(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
): Promise<RunStepsView> {
  return runStepsView(await storedSteps(db, runId, workflowId))
}

/** One step's output and tries; null when it isn't that run's. */
export function runStepExtras(
  db: DatabaseAdapter,
  stepId: string,
  runId: string,
  workflowId: string,
): Promise<RunStepExtras | null> {
  return db.getRunStepExtras(stepId, runId, workflowId)
}

/** A run's stored steps, as `GET …/steps` answers them. */
export async function storedSteps(
  db: DatabaseAdapter,
  runId: string,
  workflowId: string,
): Promise<StoredSteps<RunStepListRow>> {
  return { data: await db.listRunSteps(runId, workflowId) }
}
