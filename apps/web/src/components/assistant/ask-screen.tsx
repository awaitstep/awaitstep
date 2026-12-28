import { useEffect, type ReactNode } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { itemPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { useGoTo } from '../navigation/router-shell-link'
import { ChatThread } from './chat-thread'
import { FirstQuestion } from './first-question'
import { ChatProvider, useChat } from './use-chat'
import { useDraft } from './use-draft'

interface AskScreenProps {
  /** Where it builds. */
  place: WorkspaceSlugs
  status: AssistantStatus
  /** The chat this page began, from its URL. */
  chatId: string | null
  onChat: (chatId: string | null) => void
  /** Where the message is kept while it is typed. */
  draftKey: string
  /** Picks the place; still while an answer is on its way. */
  where?: (busy: boolean) => ReactNode
  /** Under the box. */
  children?: ReactNode
}

/**
 * One question and one box, and the chat it begins. The first workflow that
 * makes opens in the editor, with the chat beside it.
 */
export function AskScreen({
  place,
  status,
  chatId,
  onChat,
  draftKey,
  where,
  children,
}: AskScreenProps) {
  const goTo = useGoTo()
  const draft = useDraft(draftKey)

  function handleNewChat() {
    onChat(null)
  }

  const chat = useChat({ place, chatId, onStarted: onChat, onNewChat: handleNewChat })
  const started = chatId !== null || chat.live !== null || chat.refused !== null
  const about = chat.chat?.workflow
  const built = chat.live?.built
    ? itemPath(chat.live.place, { id: chat.live.built })
    : about
      ? itemPath({ ...about, org: place.org }, about)
      : null

  // It made one: the page moves on to it, as it would after New workflow.
  useEffect(() => {
    if (built && chatId) {
      goTo(`${built}?${new URLSearchParams({ chat: chatId })}`, { replace: true })
    }
  }, [built, chatId])

  function handleSend() {
    void draft.send(chat)
  }

  return (
    <FirstQuestion
      org={place.org}
      status={status}
      draft={draft}
      busy={chat.working}
      onSend={handleSend}
      onStop={chat.live ? chat.stop : undefined}
      stopping={chat.live?.stopping}
      where={where?.(chat.working)}
      said={
        started && (
          <ChatProvider value={chat}>
            <ChatThread />
          </ChatProvider>
        )
      }
    >
      {children}
    </FirstQuestion>
  )
}
