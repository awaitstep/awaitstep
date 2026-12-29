import { useState } from 'react'
import { useParams } from '@tanstack/react-router'
import type { AssistantStatus } from '@awaitstep/ir'
import { useChatAbout } from '../../data/dashboard/assistant-chats'
import { useWorkspacePlace } from '../../data/dashboard/place'
import { failureLine } from '../../lib/action-toast'
import { messageKey } from '../../lib/assistant/kept-message'
import { cannotSend } from '../../lib/assistant/words'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { chatAbout, useAssistantStore } from '../../stores/assistant-store'
import { LoadError } from '../ui/load-error'
import { CantSendNotice } from './cant-send'
import { ChatThread } from './chat-thread'
import { DockNotice } from './dock-notice'
import { FirstQuestion } from './first-question'
import { PanelScroll } from './panel-frame'
import { QuestionBox } from './question-box'
import { ChatProvider, useChat } from './use-chat'
import { useDraft } from './use-draft'
import { useOpenChanged } from './use-open-changed'

/** The workflow a page is about. */
export interface DockItem {
  id: string
  /** Absent while it loads. */
  name?: string
}

interface DockWorkflowProps {
  place: WorkspaceSlugs
  item: DockItem
  status: AssistantStatus
  /** The chat goes on in the editor. */
  onOpened: () => void
}

/** On a workflow's own pages: the one chat about it, whatever chat is held on others. */
export function DockWorkflow(props: DockWorkflowProps) {
  const { place, item } = props
  const about = useChatAbout(place.org, item.id, true)
  const canEdit = useWorkspacePlace(place)?.workspace.viewerCan.edit.allowed ?? false
  const answering = useAssistantStore((s) => chatAbout(s.answers, item.id))
  // The chat it stays on while the panel is open; undefined until something says which.
  const [kept, setKept] = useState<string | null | undefined>(undefined)
  if (answering && answering !== kept) setKept(answering)
  const chatId = kept === undefined ? about.data?.chatId : kept

  function handleRetry() {
    void about.refetch()
  }

  if (chatId === undefined) {
    if (!about.error) return <div className="flex-1" />
    return (
      <div className="px-5 py-4">
        <LoadError
          title="Couldn’t load Steppy"
          detail={failureLine(about.error, 'Try again in a moment.')}
          onRetry={handleRetry}
          retrying={about.isFetching}
        />
      </div>
    )
  }
  // As in the editor: who may only view a workflow goes on with a chat, and begins none.
  if (chatId === null && !canEdit) return <DockNotice kind="viewer" />
  return (
    <WorkflowChat
      {...props}
      chatId={chatId}
      replaces={about.data?.chatId ?? null}
      onShowChat={setKept}
    />
  )
}

interface WorkflowChatProps extends DockWorkflowProps {
  chatId: string | null
  /** The chat it has, for a new one to take the place of. */
  replaces: string | null
  onShowChat: (chatId: string | null) => void
}

function WorkflowChat({
  place,
  item,
  status,
  chatId,
  replaces,
  onShowChat,
  onOpened,
}: WorkflowChatProps) {
  const { org } = place
  // Only a run's own page has one.
  const { runId } = useParams({ strict: false }) as { runId?: string }
  const draft = useDraft(messageKey(org, item.id))

  function handleNewChat() {
    onShowChat(null)
  }

  const chat = useChat({
    place,
    chatId,
    workflowId: item.id,
    runId,
    onStarted: onShowChat,
    onNewChat: handleNewChat,
    replaces,
  })
  useOpenChanged(chat, onOpened)
  const started = chatId !== null || chat.live !== null || chat.refused !== null

  function handleSend() {
    void draft.send(chat)
  }

  const reason = cannotSend(status)
  if (reason && !started) return <CantSendNotice org={org} status={status} reason={reason} />
  return (
    <ChatProvider value={chat}>
      {started ? (
        <PanelScroll>
          <ChatThread />
        </PanelScroll>
      ) : (
        <FirstQuestion question="What should we change?" about={item.name} />
      )}
      <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
        {chat.replacing && (
          <p className="px-1 text-xs text-muted-foreground">
            Your first message deletes the old chat.
          </p>
        )}
        <QuestionBox
          org={org}
          status={status}
          draft={draft}
          mentions={{ place, workflowId: item.id }}
          busy={chat.working || chat.loading}
          onSend={handleSend}
          onStop={chat.live ? chat.stop : undefined}
          stopping={chat.live?.stopping}
          placeholder={started ? 'Continue your chat' : 'Send a Slack message when it fails'}
          tokens={chat.chat?.tokens}
        />
      </div>
    </ChatProvider>
  )
}
