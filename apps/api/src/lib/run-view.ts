import type { RunPageRecord, RunPageState, RunPageSteps } from '@awaitstep/ir'
import type { RunStateRow, RunStepShown } from '@awaitstep/db'

/** A run's steps as saved. */
export interface StoredSteps<Row extends RunStepShown = RunStepShown> {
  data: Row[]
  /** The run has ended and these are from a moment before: read again for the last of them. */
  behind?: true
}

/** What of a run moves while its page is open, as that page shows it. */
export type RunRecordView = RunPageRecord

export type RunStepsView = RunPageSteps

/** One message of the page's stream, and one poll of it: the same shape. */
export type RunView = RunPageState

export function runRecordView(run: RunStateRow): RunRecordView {
  return { status: run.status, output: run.output, error: run.error, updatedAt: run.updatedAt }
}

/** The steps in the page's fields alone, whatever else their rows carry. */
export function runStepsView(
  steps: Omit<StoredSteps, 'data'> & { data: RunStepShown[] },
): RunStepsView {
  return {
    ...steps,
    data: steps.data.map((row) => ({
      id: row.id,
      nodeId: row.nodeId,
      stepName: row.stepName,
      // Stored as text; only these are ever written (`RunStepKind`, `RunStepStatus`).
      kind: row.kind as RunPageSteps['data'][number]['kind'],
      stepIndex: row.stepIndex,
      status: row.status as RunPageSteps['data'][number]['status'],
      attemptCount: row.attemptCount,
      error: row.error,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    })),
  }
}
