import type { AssistantAction } from '@awaitstep/ir'

/**
 * Whether the Assistant goes on by itself once `action` is done: what was
 * asked is a step on the way, and no other such step waits. One that waits
 * for the same workflow doesn't count: it is out of date by then.
 */
export function goesOnAfter(action: AssistantAction, all: readonly AssistantAction[]): boolean {
  if (!isStep(action)) return false
  return !all.some(
    (other) =>
      other.id !== action.id &&
      isStep(other) &&
      other.status === 'waiting' &&
      !other.stale &&
      (other.workflowId === null || other.workflowId !== action.workflowId),
  )
}

function isStep({ kind }: AssistantAction): boolean {
  return kind === 'variables' || kind === 'publish' || kind === 'install'
}
