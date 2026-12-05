import type { DeliveredStep, RunDelivery } from '@awaitstep/sdk'

/** A step as a run tracker delivers it: done at its first try, a few seconds before `now`. */
export function deliveredStep(
  name: string,
  now: number,
  more: Partial<DeliveredStep> = {},
): DeliveredStep {
  const kind = more.kind ?? 'do'
  const index = more.index ?? 0
  return {
    name,
    kind,
    index,
    status: 'complete',
    attempt: 1,
    output: null,
    error: null,
    startedAt: now - 4_000,
    endedAt: now - 3_000,
    waitUntil: null,
    attempts: [],
    rev: 1,
    ...more,
    key: `${kind}:${index}:${name}`,
  }
}

/** A delivery of a run that is going, with nothing of its steps to say. */
export function runDelivery(now: number, more: Partial<RunDelivery> = {}): RunDelivery {
  return {
    workflow: 'my-flow',
    runId: 'order-42',
    generation: now - 5_000,
    instanceAt: now - 6_000,
    statusAt: now - 5_000,
    rev: 3,
    runRev: 1,
    status: 'running',
    endedBy: null,
    startedAt: now - 5_000,
    endedAt: null,
    output: null,
    error: null,
    checkedAt: now - 1_000,
    steps: [],
    stepCount: more.steps?.length ?? 0,
    more: false,
    missingSteps: [],
    ...more,
  }
}
