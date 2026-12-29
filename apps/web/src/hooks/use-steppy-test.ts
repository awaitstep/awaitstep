import { useEffect } from 'react'
import type { AssistantChat } from '@awaitstep/ir'
import { usePressedTest } from '../data/dashboard/assistant-chats'
import { followedTest, testGoesOn } from '../lib/assistant/followed-test'
import type { WorkspaceSurface } from '../lib/workflows/surfaces'
import { useHeldViewStore } from '../stores/held-view-store'
import { useTestStatus } from './use-followed-test'

/** A test Steppy was told to start, which hasn't answered yet. */
export interface AskedTest {
  /** When it was pressed in this tab; null when it was in another. */
  since: number | null
}

export interface SteppyTest {
  /** It is being started, or its run goes on. */
  testing: boolean
  asked: AskedTest | null
}

/** Steppy's test of the open workflow, as its chat has it. */
export function useSteppyTest(
  chat: AssistantChat | undefined,
  chatId: string | null,
  workflowId: string,
): SteppyTest {
  const since = usePressedTest(chatId, workflowId)
  const action = chat?.turns
    .at(-1)
    ?.actions.filter(({ kind }) => kind === 'test')
    .at(-1)
  const run = followedTest(action, true, workflowId)
  const status = useTestStatus(run)
  const working = action?.status === 'working' && action.workflowId === workflowId
  const starting = since !== null || working
  return {
    testing: testGoesOn({ starting, run, status }),
    asked: starting ? { since } : null,
  }
}

/** Keeps the person in this view while Steppy tests the workflow in it. */
export function useHeldView(workflowId: string, view: WorkspaceSurface, testing: boolean) {
  const hold = useHeldViewStore((s) => s.hold)
  useEffect(() => {
    if (!testing) return
    hold({ workflowId, view })
    return () => hold(null)
  }, [workflowId, view, testing, hold])
}
