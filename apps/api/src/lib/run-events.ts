import type { RunStepShown } from '@awaitstep/db'

export type RunStreamEvent =
  | { event: 'run'; data: { status: string } }
  | {
      event: 'step'
      data: { name: string; kind: string; index: number; status: string; attemptCount: number }
    }

/** A run as two reads of it are compared: its status and its stored steps. */
export interface RunSeen {
  status: string
  steps: RunStepShown[]
}

// Labels are node ids plus optional ` [n]` / `--suffix` decorations, none of
// which contain '|', so it is a safe composite-key separator.
function stepKey(step: RunStepShown): string {
  return `${step.kind}|${step.stepName}|${step.stepIndex}`
}

/**
 * Events worth pushing to a live viewer between two reads of a run:
 * a run status change, and every step whose status or attempt count moved
 * (new steps included). Unchanged steps emit nothing, so a quiet tick costs
 * the viewer no work.
 */
export function diffRun(previous: RunSeen | null, current: RunSeen): RunStreamEvent[] {
  const events: RunStreamEvent[] = []
  if (!previous || previous.status !== current.status) {
    events.push({ event: 'run', data: { status: current.status } })
  }
  // The same list as before: no step moved.
  if (previous && previous.steps === current.steps) return events
  const before = new Map((previous?.steps ?? []).map((s) => [stepKey(s), s]))
  for (const step of current.steps) {
    const prior = before.get(stepKey(step))
    if (prior && prior.status === step.status && prior.attemptCount === step.attemptCount) continue
    events.push({
      event: 'step',
      data: {
        name: step.stepName,
        kind: step.kind,
        index: step.stepIndex,
        status: step.status,
        attemptCount: step.attemptCount,
      },
    })
  }
  return events
}
