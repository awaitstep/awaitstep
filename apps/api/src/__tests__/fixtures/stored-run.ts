import type { RunStateWithSteps, RunStepShown } from '@awaitstep/db'

/** A step as the database lists it for a run's page. */
export function storedStep(
  name: string,
  status = 'running',
  more: Partial<RunStepShown> = {},
): RunStepShown {
  return {
    id: `id-${name}-${more.stepIndex ?? 1}`,
    nodeId: null,
    stepName: name,
    kind: 'do',
    stepIndex: 1,
    status,
    attemptCount: 1,
    error: null,
    startedAt: null,
    endedAt: null,
    ...more,
  }
}

/** What a read of a stored run answers: its status, its steps (null when none were delivered since). */
export function storedRead(
  status: string,
  steps: RunStepShown[] | null = [],
  rev = 1,
  record: Partial<RunStateWithSteps['record']> = {},
): RunStateWithSteps {
  return {
    record: { status, output: null, error: null, updatedAt: 't', ...record },
    steps,
    stepsAt: { generation: 1, rev },
  }
}
