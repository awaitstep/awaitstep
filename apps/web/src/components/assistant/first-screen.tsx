import { useEffect, useState } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { organizationModel } from '../../lib/assistant/model-home'
import { itemPath, type WorkspaceSlugs } from '../../lib/dashboard-paths'
import { NewItemDialog } from '../items/new-item-dialog'
import { useNewItem } from '../items/use-new-item'
import { useGoTo } from '../navigation/router-shell-link'
import { Button } from '../ui/button'
import { ChatThread } from './chat-thread'
import { MessageBox } from './message-box'
import { ModelDialog } from './model-dialog'
import { ChatProvider, useChat } from './use-chat'
import { useDraft } from './use-draft'

interface FirstScreenProps {
  place: WorkspaceSlugs
  status: AssistantStatus
  /** The chat this page began, from its URL. */
  chatId: string | null
  onChat: (chatId: string | null) => void
}

/**
 * The home of a project nothing was built in: one question and one box. The
 * first workflow it makes opens in the editor, with the chat beside it.
 */
export function FirstScreen({ place, status, chatId, onChat }: FirstScreenProps) {
  const goTo = useGoTo()
  const newItem = useNewItem()
  const draft = useDraft(`awaitstep-first-message:${place.org}/${place.project}`)
  const [connecting, setConnecting] = useState(false)

  function handleNewChat() {
    onChat(null)
  }

  const chat = useChat({ place, chatId, onStarted: onChat, onNewChat: handleNewChat })
  const built = chat.live?.built ?? chat.chat?.workflow?.id ?? null
  const started = chatId !== null || chat.live !== null || chat.refused !== null
  const askFirst = !status.provider && !status.canManage

  // It made one: the page moves on to it, as it would after New workflow.
  useEffect(() => {
    if (built && chatId) {
      goTo(`${itemPath(place, { id: built })}?${new URLSearchParams({ chat: chatId })}`, {
        replace: true,
      })
    }
  }, [built, chatId])

  function handleSend() {
    if (status.provider) void draft.send(chat)
    else if (status.canManage) setConnecting(true)
  }

  function handleConnected() {
    void draft.send(chat)
  }

  function handleCloseDialog() {
    setConnecting(false)
  }

  function handleEmpty() {
    newItem.start('workflow', 'blank')
  }

  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-[680px] flex-col justify-center gap-8">
      {started ? (
        <ChatProvider value={chat}>
          <ChatThread />
        </ChatProvider>
      ) : (
        <h1 className="text-center text-3xl font-semibold tracking-tight">
          What are you building today?
        </h1>
      )}
      <div className="flex flex-col gap-4">
        <MessageBox
          large
          autoFocus
          value={draft.text}
          onChange={draft.change}
          onSend={handleSend}
          onStop={chat.live ? chat.stop : undefined}
          stopping={chat.live?.stopping}
          busy={chat.working || askFirst}
          placeholder="Wait 3 days for a payment, then send a reminder"
        />
        {askFirst && (
          <p className="text-center text-sm text-muted-foreground">
            {status.askName ?? 'An organization owner'} needs to connect a model first.
          </p>
        )}
        <Button
          type="button"
          variant="ghost"
          className="self-center text-muted-foreground"
          onClick={handleEmpty}
        >
          Start with an empty workflow
        </Button>
      </div>
      {connecting && (
        <ModelDialog
          home={organizationModel(place.org)}
          model={null}
          short
          submitLabel="Connect and build"
          onSaved={handleConnected}
          onClose={handleCloseDialog}
        />
      )}
      {newItem.dialog && <NewItemDialog slugs={place} {...newItem.dialog} />}
    </section>
  )
}
