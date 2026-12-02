import type { RunStepsResponse, RunSummary } from './api-client'
import { isTerminalRunStatus } from './run-steps'

/** A run's steps as the editor's last-run overlay holds them (the run's own page holds its own). */
export const runStepsKey = (workflowId: string, runId: string | undefined) =>
  ['workflow-run-steps', workflowId, runId] as const

/** The steps as held: `settled` once the run's stream has sent the last of them. */
export type HeldSteps = RunStepsResponse & { settled?: true }

/** A read that failed this once takes nothing off the page. */
export function keepShown(shown: HeldSteps | undefined, next: RunStepsResponse): HeldSteps {
  return next.unavailable && shown?.data.length ? { ...shown, unavailable: true } : next
}

const SENT = ['status', 'output', 'error', 'updatedAt'] as const

/** What a stream sends of a run's record. */
export type RunPatch = Pick<RunSummary, 'status' | 'output' | 'error' | 'updatedAt'>

/** The record with what was sent of it; one that has ended does not start again. */
export function patchRun<T extends RunPatch>(run: T | undefined, patch: RunPatch): T | undefined {
  if (!run) return run
  if (isTerminalRunStatus(run.status) && !isTerminalRunStatus(patch.status)) return run
  if (SENT.every((field) => run[field] === patch[field])) return run
  return { ...run, ...patch }
}
