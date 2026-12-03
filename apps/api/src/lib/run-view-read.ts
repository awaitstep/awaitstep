import type {
  DatabaseAdapter,
  RunStateWithSteps,
  RunStepExtras,
  RunStepListRow,
} from '@awaitstep/db'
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
  return found && { record: runRecordView(found.record), steps: runStepsView(storedOf(found)) }
}

function storedOf(found: Omit<RunStateWithSteps, 'record'>): StoredSteps {
  return {
    data: found.steps,
    ...behindWhile(found.endUnconfirmed),
  }
}

/**
 * Stored steps are behind while their run's end is only its own report's:
 * the read that confirms it saves the last of them, so the page asks again.
 */
export function behindWhile(endUnconfirmed: boolean): Pick<StoredSteps, 'behind'> {
  return endUnconfirmed ? { behind: true } : {}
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
  const { steps, endUnconfirmed } = await db.listRunSteps(runId, workflowId)
  return {
    data: steps,
    ...behindWhile(endUnconfirmed),
  }
}
