import type { DatabaseAdapter, RunOutcome } from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { tellRunFailed, type FailureAlerting } from './run-failure.js'
import { failureMessage } from './run-record.js'

export interface RecordedRun {
  runId: string
  workflowId: string
  organizationId: string
}

/**
 * Has recorded function calls' failures told, for whoever recorded them outside
 * a request: one read for them all, then a notice for each that failed.
 * Answers each run's status in order, or null where the run isn't that
 * organization's or telling of it failed (one run's trouble is not another's).
 * A workflow's run is not touched: its record is what its own tracker
 * delivers, and its failure is told when that arrives.
 */
export async function settleRuns(
  db: DatabaseAdapter,
  refs: readonly RecordedRun[],
  emails?: AppEmails,
  alerting?: FailureAlerting,
): Promise<Array<string | null>> {
  if (refs.length === 0) return []
  // Only a run of that organization's workflow is found.
  const outcomes = await db.getRunOutcomes(refs)
  return Promise.all(
    outcomes.map((run, at) =>
      run ? settled(db, refs[at]!, run, emails, alerting).catch(() => null) : null,
    ),
  )
}

async function settled(
  db: DatabaseAdapter,
  ref: RecordedRun,
  run: RunOutcome,
  emails?: AppEmails,
  alerting?: FailureAlerting,
): Promise<string> {
  const { place, workflowName, workflowKind } = run
  // By what the workflow is, not by the run's id: a run may be named anything.
  if (workflowKind !== 'script') return run.status
  if (run.status === 'errored') {
    await tellRunFailed(
      db,
      {
        place,
        workflowId: ref.workflowId,
        workflowName,
        runId: ref.runId,
        call: { errorMessage: failureMessage(run.error) },
      },
      null,
      emails,
      alerting,
    )
  }
  return run.status
}

/** A function call that failed, counted and not recorded: no run to read its place from. */
export interface FailedCall {
  organizationId: string
  workflowId: string
  /** The call's error as recorded (`{ name, message }` JSON); null for none. */
  error: string | null
}

/**
 * Tells the watchers of each function that failed calls, once per function
 * (its newest failure; repeats fold into one notice as a run's do). One that
 * is not that organization's is left out.
 */
export async function tellFunctionsFailed(
  db: DatabaseAdapter,
  calls: readonly FailedCall[],
  emails?: AppEmails,
  alerting?: FailureAlerting,
): Promise<void> {
  const newest = new Map<string, FailedCall>()
  for (const call of calls) newest.set(`${call.organizationId}/${call.workflowId}`, call)
  const failed = [...newest.values()]
  if (failed.length === 0) return
  // Every function's name and place in one read.
  const places = await db.getWorkflowFailurePlaces(failed)
  await Promise.all(
    failed.map(async (call, at) => {
      const found = places[at]
      if (!found) return
      await tellRunFailed(
        db,
        {
          place: found.place,
          workflowId: call.workflowId,
          workflowName: found.workflowName,
          call: { errorMessage: failureMessage(call.error) },
        },
        null,
        emails,
        alerting,
      )
    }),
  )
}
