import type { AssistantAction } from '@awaitstep/ir'
import { isFinalInstanceStatus } from '../ide/session-log'

/** A run of Steppy's test, followed in the editor of the workflow it is of. */
export interface FollowedRun {
  workflowId: string
  sessionId: string
  instanceId: string
  /** It had ended when the answer was read. */
  done: boolean
}

/** The newest message's test, when it is of the open workflow: its editor can follow it. */
export function followedTest(
  action: AssistantAction | undefined,
  latest: boolean,
  workflowId: string | null,
): FollowedRun | null {
  const test = action?.result?.test
  if (!latest || !workflowId || action?.workflowId !== workflowId) return null
  return test?.instanceId ? { ...test, workflowId, instanceId: test.instanceId } : null
}

/**
 * How a followed run stands. Null once nothing more comes of it here: before
 * it ended its session did, the person picked or started another run, or the
 * session turned out not to know it.
 */
export function runStatus(input: {
  instanceId: string
  /** Its status as last read. */
  seen: string | undefined
  /** Its session is the one open, and running. */
  sessionRuns: boolean
  /** The run the session's stream reads now. */
  streamed: { id: string; done: boolean } | undefined
}): string | null {
  const { instanceId, seen, sessionRuns, streamed } = input
  if (seen !== undefined && isFinalInstanceStatus(seen)) return seen
  if (!sessionRuns) return null
  if (streamed && (streamed.id !== instanceId || streamed.done)) return null
  return seen ?? 'running'
}

/** Steppy's test still has the workflow: it is being started, or its run hasn't ended. */
export function testGoesOn(input: {
  /** The press hasn't been answered, here or in another tab. */
  starting: boolean
  run: FollowedRun | null
  /** As `runStatus` has it. */
  status: string | null
}): boolean {
  if (input.starting) return true
  if (!input.run || input.run.done) return false
  return input.status !== null && !isFinalInstanceStatus(input.status)
}
