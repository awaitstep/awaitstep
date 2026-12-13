import type { RunPage, RunPageRecord, RunPageState, RunPageSteps } from '@awaitstep/ir'
import { patchRun, type HeldSteps } from './run-steps-cache'

/** A run's page as it is held: what it opened on, with what has moved since written in. */
export const runPageKey = (workflowId: string, runId: string) =>
  ['run-page', workflowId, runId] as const

export interface HeldRunPage extends Omit<RunPage, 'steps'> {
  steps?: HeldSteps
}

/** The page with what was sent of its record; its steps and graph are the same objects. */
export function withRecord(
  held: HeldRunPage | undefined,
  record: RunPageRecord,
): HeldRunPage | undefined {
  if (!held) return held
  const run = patchRun(held.run, record)
  return run === held.run ? held : { ...held, run: run! }
}

/** The page with the steps just read or sent. */
export function withSteps(
  held: HeldRunPage | undefined,
  steps: RunPageSteps,
): HeldRunPage | undefined {
  return held && { ...held, steps }
}

/** The page with one poll of what moves. */
export function withState(held: HeldRunPage, state: RunPageState): HeldRunPage {
  return withSteps(withRecord(held, state.record), state.steps) ?? held
}
