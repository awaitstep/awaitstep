import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type {
  AssistantChat,
  AssistantCodePiece,
  AssistantMention,
  AssistantNote,
  AssistantProposedChange,
} from '@awaitstep/ir'
import { useAssistantChat } from '../../data/dashboard/assistant-chats'
import { forgetMessage, messageKey } from '../../lib/assistant/kept-message'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import {
  chatKey,
  useAssistantStore,
  type LiveAnswer,
  type RefusedMessage,
  type Sent,
} from '../../stores/assistant-store'
import { replacedKey, useReplacedChatStore } from '../../stores/replaced-chat-store'

interface ChatOptions {
  place: WorkspaceSlugs
  /** Null before the first message. */
  chatId: string | null
  /** The workflow open beside it. */
  workflowId?: string
  /** The run of it whose page is open. */
  runId?: string
  /** That workflow's canvas is on the page: a test shows on it. */
  onCanvas?: boolean
  /** What is open has changes that aren't saved: they count as somebody else's. */
  unsaved?: boolean
  /** Before a message goes: false keeps it. */
  beforeSend?: () => Promise<boolean>
  /** The first message was taken: the chat has an id. Not called once the page is gone. */
  onStarted: (chatId: string) => void
  onNewChat?: () => void
  /** Shows a change where the workflow is open. */
  onShow?: (change: AssistantProposedChange) => void
  /** The chat a new one takes the place of, when it wasn't started from one here. */
  replaces?: string | null
}

/** What a message goes with besides its words. */
export interface SentWith {
  note?: AssistantNote
  mentions?: AssistantMention[]
  code?: AssistantCodePiece[]
}

export interface ChatState {
  place: WorkspaceSlugs
  chatId: string | null
  workflowId: string | null
  onCanvas: boolean
  unsaved: boolean
  chat: AssistantChat | undefined
  /** `chat` is as the server has it now, not kept from before and being read again. */
  fresh: boolean
  /** Its first message deletes the chat it takes the place of. */
  replacing: boolean
  /** The chat could not be read. */
  error: Error | null
  loading: boolean
  /** The answer this tab is getting. */
  live: LiveAnswer | null
  /** An answer is being written, here or in another tab, or a message is about to go. */
  working: boolean
  refused: RefusedMessage | null
  /** The last message was kept back: what is open couldn't be saved. */
  heldBack: boolean
  /** The promise waits for the whole answer. */
  send: (text: string, sentWith?: SentWith) => Promise<Sent>
  stop: () => void
  retryRead: () => void
  /** Where a workflow the chat touched is; null when it is gone, or not the viewer's to open. */
  whereIs: (workflowId: string) => WorkspaceSlugs | null
  onNewChat: (() => void) | null
  /** Shows a change of the open workflow; null where none is open. */
  show: ((change: AssistantProposedChange) => void) | null
  /** Saves the person's own edits; null where they have none. */
  saveFirst: (() => Promise<boolean>) | null
}

/** One chat on a page: what was said, what is being said, and how to say something. */
export function useChat({
  place,
  chatId,
  workflowId,
  runId,
  onCanvas = false,
  unsaved = false,
  beforeSend,
  onStarted,
  onNewChat,
  onShow,
  replaces = null,
}: ChatOptions): ChatState {
  const key = chatKey(chatId, place, workflowId)
  const live = useAssistantStore((s) => s.answers[key] ?? null)
  const refused = useAssistantStore((s) => s.refused[key] ?? null)
  const read = useAssistantChat(place.org, chatId, live !== null)
  const leftKey = replacedKey(place.org, workflowId)
  const left = useReplacedChatStore((s) => s.replaced[leftKey])
  const preparing = useRef(false)
  const [isPreparing, setIsPreparing] = useState(false)
  const [notSaved, setNotSaved] = useState(false)
  const onPage = useRef(true)
  useEffect(() => {
    onPage.current = true
    return () => {
      onPage.current = false
    }
  }, [])

  function setPreparing(on: boolean) {
    preparing.current = on
    setIsPreparing(on)
  }

  function handleTaken(id: string) {
    if (chatId === null && onPage.current) onStarted(id)
  }

  async function send(text: string, sentWith?: SentWith): Promise<Sent> {
    if (beforeSend) {
      // A second message meanwhile would begin a chat of its own.
      if (preparing.current) return 'held'
      setNotSaved(false)
      setPreparing(true)
      const ready = await beforeSend().finally(() => setPreparing(false))
      if (!ready) {
        setNotSaved(true)
        return 'held'
      }
    }
    const old = chatId === null ? (left ?? replaces) : null
    const input = {
      place,
      chatId,
      text,
      ...sentWith,
      workflowId,
      runId,
      ...(old && { replaces: old }),
    }
    return useAssistantStore.getState().send(input, (id) => {
      if (chatId === null) useReplacedChatStore.getState().forget(leftKey)
      forgetMessage(messageKey(place.org, workflowId), text)
      handleTaken(id)
    })
  }

  function startNew() {
    if (chatId !== null) useReplacedChatStore.getState().leave(leftKey, chatId)
    onNewChat?.()
  }

  function stop() {
    useAssistantStore.getState().stop(key)
  }

  function retryRead() {
    void read.refetch()
  }

  function whereIs(id: string): WorkspaceSlugs | null {
    const about = read.data?.workflow
    const found = read.data?.workflows[id] ?? (about?.id === id ? about : null)
    return found && { org: place.org, project: found.project, workspace: found.workspace }
  }

  return {
    place,
    chatId,
    workflowId: workflowId ?? null,
    onCanvas,
    unsaved,
    chat: read.data,
    fresh: read.isSuccess && !read.isFetching,
    replacing: chatId === null && live === null && Boolean(left ?? replaces),
    error: read.data ? null : read.error,
    loading: chatId !== null && live === null && read.isPending,
    live,
    working: isPreparing || live !== null || read.data?.turns.at(-1)?.state === 'running',
    refused,
    heldBack: notSaved && unsaved,
    send,
    stop,
    retryRead,
    whereIs,
    onNewChat: onNewChat ? startNew : null,
    show: onShow ?? null,
    saveFirst: beforeSend ?? null,
  }
}

const ChatContext = createContext<ChatState | null>(null)

export const ChatProvider = ChatContext.Provider

export function useThisChat(): ChatState {
  const chat = useContext(ChatContext)
  if (!chat) throw new Error('A part of a chat rendered outside it')
  return chat
}
