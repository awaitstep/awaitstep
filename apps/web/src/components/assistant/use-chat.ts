import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { AssistantChat, AssistantNote } from '@awaitstep/ir'
import { useAssistantChat } from '../../data/dashboard/assistant-chats'
import type { WorkspaceSlugs } from '../../lib/dashboard-paths'
import {
  chatKey,
  useAssistantStore,
  type LiveAnswer,
  type RefusedMessage,
  type Sent,
} from '../../stores/assistant-store'

interface ChatOptions {
  place: WorkspaceSlugs
  /** Null before the first message. */
  chatId: string | null
  /** The workflow open beside it. */
  workflowId?: string
  /** What is open has changes that aren't saved: they count as somebody else's. */
  unsaved?: boolean
  /** Before a message goes: false keeps it. */
  beforeSend?: () => Promise<boolean>
  /** The first message was taken: the chat has an id. Not called once the page is gone. */
  onStarted: (chatId: string) => void
  onNewChat?: () => void
  /** It can only be read: there is no place left to go on in. */
  over?: boolean
}

export interface ChatState {
  place: WorkspaceSlugs
  chatId: string | null
  workflowId: string | null
  unsaved: boolean
  chat: AssistantChat | undefined
  /** `chat` is as the server has it now, not kept from before and being read again. */
  fresh: boolean
  over: boolean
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
  /** `onTaken` comes as soon as the server has it; the promise waits for the whole answer. */
  send: (text: string, note?: AssistantNote, onTaken?: () => void) => Promise<Sent>
  stop: () => void
  retryRead: () => void
  /** Where a workflow the chat touched is; null when it is gone, or not the viewer's to open. */
  whereIs: (workflowId: string) => WorkspaceSlugs | null
  onNewChat: (() => void) | null
}

/** One chat on a page: what was said, what is being said, and how to say something. */
export function useChat({
  place,
  chatId,
  workflowId,
  unsaved = false,
  beforeSend,
  onStarted,
  onNewChat,
  over = false,
}: ChatOptions): ChatState {
  const key = chatKey(chatId, place, workflowId)
  const live = useAssistantStore((s) => s.answers[key] ?? null)
  const refused = useAssistantStore((s) => s.refused[key] ?? null)
  const read = useAssistantChat(place.org, chatId, live !== null)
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

  async function send(text: string, note?: AssistantNote, onTaken?: () => void): Promise<Sent> {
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
    return useAssistantStore
      .getState()
      .send({ place, chatId, text, ...(note && { note }), workflowId }, (id) => {
        onTaken?.()
        handleTaken(id)
      })
  }

  function stop() {
    useAssistantStore.getState().stop(key)
  }

  function retryRead() {
    void read.refetch()
  }

  function whereIs(id: string): WorkspaceSlugs | null {
    const found = read.data?.workflows[id]
    return found ? { org: place.org, ...found } : null
  }

  return {
    place,
    chatId,
    workflowId: workflowId ?? null,
    unsaved,
    chat: read.data,
    fresh: read.isSuccess && !read.isFetching,
    over,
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
    onNewChat: onNewChat ?? null,
  }
}

const ChatContext = createContext<ChatState | null>(null)

export const ChatProvider = ChatContext.Provider

export function useThisChat(): ChatState {
  const chat = useContext(ChatContext)
  if (!chat) throw new Error('A part of a chat rendered outside it')
  return chat
}
