import type { AssistantTurn } from '@awaitstep/ir'

/** The face the Assistant has beside an answer. */
export type AnswerMood = 'waiting' | 'work' | 'yay' | 'sorry'

interface AnswerNow {
  /** Something it asked for was pressed, and is on its way. */
  pressing: boolean
  /** What was last pressed could not be done. */
  pressFailed: boolean
  /** How its test goes where it is followed; null when nothing more is known than the turn says. */
  testStatus: string | null
}

/** How the newest answer stands: what happened last counts. */
export function answerMood(
  { state, actions, changes, undo }: AssistantTurn,
  { pressing, pressFailed, testStatus }: AnswerNow,
): AnswerMood {
  if (pressing || state === 'running' || actions.some(({ status }) => status === 'working')) {
    return 'work'
  }
  if (pressFailed) return 'sorry'
  const last = actions.filter((action) => action.status !== 'waiting' || action.stale).at(-1)
  if (last?.kind === 'test' && last.status === 'done') {
    const { test, error } = last.result ?? {}
    if (error) return 'sorry'
    if (test?.done) return test.passed ? 'yay' : 'sorry'
    if (testStatus === null) return 'waiting'
    if (testStatus === 'complete') return 'yay'
    return testStatus === 'errored' || testStatus === 'terminated' ? 'sorry' : 'work'
  }
  if (last) {
    // A test out of date shows nothing of it.
    const problem = last.status === 'failed' || (last.status === 'waiting' && last.kind !== 'test')
    if (problem) return 'sorry'
    // Why the answer stopped still shows.
    if (last.status !== 'waiting' && state !== 'failed') return 'waiting'
  }
  if (state === 'failed') return 'sorry'
  const undone = undo.length > 0 && undo.every((change) => change.undone)
  return state === 'done' && changes.length > 0 && !undone ? 'yay' : 'waiting'
}
