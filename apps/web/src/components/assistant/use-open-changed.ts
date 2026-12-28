import { useEffect, useState } from 'react'
import type { AssistantChat } from '@awaitstep/ir'
import { itemPath } from '../../lib/dashboard-paths'
import { useGoTo } from '../navigation/router-shell-link'
import type { ChatState } from './use-chat'

/** The test its last message started, while that goes on: it is followed on the canvas. */
function goingTest(chat: AssistantChat): string | null {
  const test = chat.turns
    .at(-1)
    ?.actions.filter((action) => action.kind === 'test')
    .at(-1)
  const run = test?.result?.test
  return test && run && !run.done && !test.result?.error ? test.id : null
}

/**
 * On a workflow's own pages: once the chat changes a workflow, or a test of
 * it starts, that opens in the editor with the chat beside it. What had begun
 * before the panel opened doesn't: they came away from there.
 */
export function useOpenChanged({ live, chat, chatId, place }: ChatState, onOpen: () => void) {
  const goTo = useGoTo()
  const [builtBefore] = useState(() => Boolean(live?.built))
  const [testBefore, setTestBefore] = useState<string | null | undefined>(undefined)
  if (chat && testBefore === undefined) setTestBefore(goingTest(chat))

  const built = !builtBefore && live?.built ? live.built : null
  const test = chat ? goingTest(chat) : null
  const about = chat?.workflow
  const tested = testBefore !== undefined && test && test !== testBefore && about ? about : null
  const opens = built ?? tested
  const path = opens ? itemPath({ ...opens, org: place.org }, opens) : null

  useEffect(() => {
    if (!path || !chatId) return
    goTo(`${path}?${new URLSearchParams({ chat: chatId })}`)
    onOpen()
  }, [path, chatId])
}
