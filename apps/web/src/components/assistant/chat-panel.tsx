import { useState } from 'react'
import { History, Plus, Sparkles, X } from 'lucide-react'
import type { AssistantChatItem } from '@awaitstep/ir'
import { itemPath } from '../../lib/dashboard-paths'
import { OWN_KEYS_ATTRIBUTE } from '../../lib/shortcuts/key-context'
import { useGoTo } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { ChatHistory } from './chat-history'
import { ChatThread } from './chat-thread'
import { MessageBox } from './message-box'
import { ChatProvider, type ChatState } from './use-chat'
import { useDraft } from './use-draft'

/** The panel on a new chat, in the editor's URL. */
export const NEW_CHAT = 'new'

interface ChatPanelProps {
  chat: ChatState
  /** The panel shows this chat, or a new one (`NEW_CHAT`). */
  onOpenChat: (id: string) => void
  onClose: () => void
}

/** The Assistant beside the canvas: one chat, or the list of them. */
export function ChatPanel({ chat, onOpenChat, onClose }: ChatPanelProps) {
  const { place, workflowId, live, working } = chat
  const goTo = useGoTo()
  const [listOpen, setListOpen] = useState(false)
  const draft = useDraft()

  function handleToggleList() {
    setListOpen(!listOpen)
  }

  function handleNew() {
    setListOpen(false)
    onOpenChat(NEW_CHAT)
  }

  function handlePick({ id, workflow }: AssistantChatItem) {
    setListOpen(false)
    if (!workflow || workflow.id === workflowId) {
      onOpenChat(id)
      return
    }
    const home = { org: place.org, project: workflow.project, workspace: workflow.workspace }
    goTo(`${itemPath(home, workflow)}?${new URLSearchParams({ chat: id })}`)
  }

  function handleDeleted(id: string) {
    if (id === chat.chatId) onOpenChat(NEW_CHAT)
  }

  function handleSend() {
    void draft.send(chat)
  }

  // The canvas's own keys (delete, undo, A) must not act on what is typed here.
  function handleKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    event.stopPropagation()
  }

  return (
    <aside
      aria-label="Assistant"
      onKeyDown={handleKeyDown}
      {...{ [OWN_KEYS_ATTRIBUTE]: '' }}
      className="flex w-[400px] shrink-0 flex-col border-l border-border bg-card max-[900px]:absolute max-[900px]:inset-0 max-[900px]:z-30 max-[900px]:w-full max-[900px]:border-l-0"
    >
      <header className="flex h-14 shrink-0 items-center gap-1 pl-5 pr-3">
        <h2 className="flex flex-1 items-center gap-2 text-sm font-semibold">
          {!listOpen && <Sparkles className="size-4" aria-hidden="true" />}
          {listOpen ? 'Your chats' : 'Assistant'}
        </h2>
        {listOpen ? (
          <PanelButton label="New chat" onClick={handleNew}>
            <Plus aria-hidden="true" />
          </PanelButton>
        ) : (
          <PanelButton label="Your chats" onClick={handleToggleList}>
            <History aria-hidden="true" />
          </PanelButton>
        )}
        <PanelButton label="Close" onClick={listOpen ? handleToggleList : onClose}>
          <X aria-hidden="true" />
        </PanelButton>
      </header>
      {listOpen ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <ChatHistory org={place.org} onPick={handlePick} onDeleted={handleDeleted} />
        </div>
      ) : (
        <ChatProvider value={chat}>
          {/* Reversed, so the browser keeps the newest line in view as it grows. */}
          <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-5 py-4">
            <div className="mb-auto">
              <ChatThread />
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
            {chat.heldBack && (
              <p role="alert" className="px-1 text-xs text-status-error">
                Not sent. The Assistant works on the saved workflow, so fix what blocks the save
                first.
              </p>
            )}
            <MessageBox
              value={draft.text}
              onChange={draft.change}
              onSend={handleSend}
              onStop={live ? chat.stop : undefined}
              stopping={live?.stopping}
              busy={working}
              placeholder="Ask for a change"
            />
          </div>
        </ChatProvider>
      )}
    </aside>
  )
}

function PanelButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="size-8 text-muted-foreground"
    >
      {children}
    </Button>
  )
}
