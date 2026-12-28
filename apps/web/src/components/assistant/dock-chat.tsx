import { useState } from 'react'
import type { AssistantStatus, BuildPlace } from '@awaitstep/ir'
import { useAssistantChat, useRecentChats } from '../../data/dashboard/assistant-chats'
import { ApiError } from '../../lib/api-client'
import { messageKey } from '../../lib/assistant/kept-message'
import { cannotSend } from '../../lib/assistant/words'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import { chatKey, useAssistantStore } from '../../stores/assistant-store'
import type { ScopeSlugs } from '../../types/dashboard/scope'
import { recentProjects, recentWorkspaces } from '../navigation/scope-memory'
import { Select } from '../ui/select'
import { ChatThread } from './chat-thread'
import { startWhere, whereOptions } from './build-where'
import { CantSendNotice } from './cant-send'
import { FirstQuestion } from './first-question'
import { PanelScroll } from './panel-frame'
import { QuestionBox } from './question-box'
import { RecentChats } from './recent-chats'
import { ChatProvider, useChat } from './use-chat'
import { useDraft } from './use-draft'
import { useOpenBuilt } from './use-open-built'

interface DockChatProps {
  /** The page it is over. */
  slugs: ScopeSlugs
  chatId: string | null
  status: AssistantStatus
  /** At least one. */
  places: BuildPlace[]
  onShowChat: (chatId: string | null) => void
  /** What it made is opening in the editor. */
  onOpened: () => void
}

/** A new chat goes where it is picked to; one that has begun stays where it was held. */
export function DockChat({
  slugs,
  chatId: shown,
  status,
  places,
  onShowChat,
  onOpened,
}: DockChatProps) {
  const { org } = slugs
  const at = `${slugs.project ?? ''}/${slugs.workspace ?? ''}`
  // Picked on this page: on another one, that page's own place counts again.
  const [picked, setPicked] = useState<{ at: string; value: string } | null>(null)
  const live = useAssistantStore((s) => (shown === null ? undefined : s.answers[shown]))
  const refused = useAssistantStore((s) => s.refused)
  const { data: stored, error } = useAssistantChat(org, shown, live !== undefined)
  // Deleted since, or someone else's who used this browser: a new one starts.
  const chatId = error instanceof ApiError && error.status === 404 ? null : shown
  const draft = useDraft(messageKey(org))
  const options = whereOptions(org, places)
  const chosen =
    options.find(({ value }) => picked?.at === at && value === picked.value) ??
    // A message waiting to be sent again keeps the place it was for.
    options.find(({ value, place }) => value === placeValue(refused[chatKey(null, place)])) ??
    startWhere(options, slugs, recentProjects(org), (project) => recentWorkspaces(org, project))!
  const held = live?.place ?? (stored?.place ? { org, ...stored.place } : null)
  const place = held ?? chosen.place

  function handleNewChat() {
    onShowChat(null)
  }

  const chat = useChat({ place, chatId, onStarted: onShowChat, onNewChat: handleNewChat })
  useOpenBuilt(chat, onOpened)
  const started = chatId !== null || chat.live !== null || chat.refused !== null

  const reason = cannotSend(status)
  const recent = useRecentChats(org, slugs.project, !started && !reason)
  const goesOn = !started && recent.data !== undefined && recent.data.length > 0

  function handlePick(value: string) {
    const next = options.find((option) => option.value === value)!
    useAssistantStore.getState().rehome(place, next.place)
    setPicked({ at, value })
  }

  function handleSend() {
    void draft.send(chat)
  }

  if (reason && !started) return <CantSendNotice org={org} status={status} reason={reason} />
  return (
    <ChatProvider value={chat}>
      {started ? (
        <PanelScroll>
          <ChatThread />
        </PanelScroll>
      ) : goesOn ? (
        <RecentChats org={org} recent={recent.data} onOpened={onOpened} />
      ) : recent.isPending ? (
        <div className="flex-1" />
      ) : (
        <FirstQuestion />
      )}
      <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
        {chat.replacing && (
          <p className="px-1 text-xs text-muted-foreground">
            Your first message deletes the old chat.
          </p>
        )}
        <QuestionBox
          org={org}
          tokens={chat.chat?.tokens}
          status={status}
          draft={draft}
          mentions={{ place }}
          busy={chat.working || chat.loading}
          onSend={handleSend}
          onStop={chat.live ? chat.stop : undefined}
          stopping={chat.live?.stopping}
          placeholder={goesOn ? 'Or build something new' : undefined}
          where={
            !held &&
            !chat.loading &&
            options.length > 1 && (
              <Select
                variant="inline"
                className="h-8 min-w-0 text-muted-foreground"
                aria-label="Where to build"
                value={chosen.value}
                onValueChange={handlePick}
                options={options}
                disabled={chat.working}
              />
            )
          }
        />
      </div>
    </ChatProvider>
  )
}

function placeValue(message: { input: { place: WorkspaceSlugs } } | undefined): string | null {
  return message ? `${message.input.place.project}/${message.input.place.workspace}` : null
}
