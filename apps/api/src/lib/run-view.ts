import type { RunDetail, RunStepListRow } from '@awaitstep/db'
import type { LiveSteps } from './live-steps.js'

/** What of a run moves while its page is open, as that page shows it. */
export type RunRecordView = Pick<RunDetail, 'status' | 'output' | 'error' | 'updatedAt'>

/** A step as a run's page lists it; its output and tries are read when it is selected. */
export type RunStepView = Pick<
  RunStepListRow,
  | 'id'
  | 'nodeId'
  | 'stepName'
  | 'kind'
  | 'stepIndex'
  | 'status'
  | 'attemptCount'
  | 'error'
  | 'startedAt'
  | 'endedAt'
>

export type RunStepsView = Omit<LiveSteps, 'data'> & { data: RunStepView[] }

export interface RunView {
  record: RunRecordView
  steps: RunStepsView
}

export function runRecordView(run: RunDetail): RunRecordView {
  return { status: run.status, output: run.output, error: run.error, updatedAt: run.updatedAt }
}

export function runStepsView(steps: LiveSteps): RunStepsView {
  return {
    ...steps,
    data: steps.data.map((row) => ({
      id: row.id,
      nodeId: row.nodeId,
      stepName: row.stepName,
      kind: row.kind,
      stepIndex: row.stepIndex,
      status: row.status,
      attemptCount: row.attemptCount,
      error: row.error,
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    })),
  }
}
