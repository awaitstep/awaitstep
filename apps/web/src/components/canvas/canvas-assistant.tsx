import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useNodesInitialized, useReactFlow } from '@xyflow/react'
import { useItemSlugs } from '../../contexts/editor-scope-context'
import { useChatAbout } from '../../data/dashboard/assistant-chats'
import { dashKeys } from '../../data/dashboard/keys'
import { useFeatureOn } from '../../lib/feature-switches'
import type { EditorSearch } from '../../lib/workflows/surfaces'
import { useAssistantStore } from '../../stores/assistant-store'
import { ChatPanel } from '../assistant/chat-panel'
import { useChat } from '../assistant/use-chat'
import { FIT_VIEW_OPTIONS } from './canvas-viewport'

/** The panel on a new chat, in the editor's URL. */
const NEW_CHAT = 'new'

export interface CanvasAssistantState {
  /** The panel is open. */
  open: boolean
  /** The chat it shows; null for a new one. */
  chatId: string | null
  /** The chat this workflow has: a new one takes its place. */
  latest: string | null
  /** The Assistant is changing this workflow: the canvas only shows it. */
  building: boolean
  /** Opens and closes the panel; null where there is no chat to open. */
  toggle: (() => void) | null
  openChat: (id: string) => void
  close: () => void
}

/** The Assistant's place on the canvas, from the URL's `?chat=`. */
export function useCanvasAssistant({
  workflowId,
  isNew,
  chatParam,
}: {
  workflowId: string
  isNew: boolean
  chatParam: string | undefined
}): CanvasAssistantState {
  const { org } = useItemSlugs()
  const navigate = useNavigate()
  const client = useQueryClient()
  const on = useFeatureOn('assistant') && !isNew
  const about = useChatAbout(org, workflowId, on).data
  const hidden = !on || about?.off === true
  const open = !hidden && chatParam !== undefined
  const latest = about?.chatId
  const building = useAssistantStore((s) =>
    Object.values(s.answers).some((answer) => answer.workflowIds.includes(workflowId)),
  )

  function show(chat: string | undefined) {
    void navigate({
      to: '.',
      search: (prev: Partial<EditorSearch>) => ({ ...prev, chat }),
      replace: true,
    })
  }

  function close() {
    show(undefined)
    // The chat just had may be the first here, or no longer the newest.
    void client.invalidateQueries({ queryKey: dashKeys.assistantPart(org, 'about', workflowId) })
  }

  function openLatest() {
    if (latest) show(latest)
  }

  return {
    open,
    chatId: chatParam === undefined || chatParam === NEW_CHAT ? null : chatParam,
    latest: latest ?? null,
    building,
    toggle: open ? close : !hidden && latest ? openLatest : null,
    openChat: show,
    close,
  }
}

interface CanvasAssistantPanelProps {
  assistant: CanvasAssistantState
  workflowId: string
  isDirty: boolean
  onSave: () => Promise<boolean>
}

/** The chat beside the canvas. What is drawn is saved before it is asked about. */
export function CanvasAssistantPanel({
  assistant,
  workflowId,
  isDirty,
  onSave,
}: CanvasAssistantPanelProps) {
  const place = useItemSlugs()

  function handleNewChat() {
    assistant.openChat(NEW_CHAT)
  }

  async function handleBeforeSend() {
    return !isDirty || onSave()
  }

  const chat = useChat({
    place,
    chatId: assistant.chatId,
    workflowId,
    unsaved: isDirty,
    beforeSend: handleBeforeSend,
    onStarted: assistant.openChat,
    onNewChat: handleNewChat,
    replaces: assistant.latest,
  })
  return <ChatPanel chat={chat} onClose={assistant.close} />
}

/** Keeps the whole graph in view while the Assistant builds it. */
export function FitWhileBuilding({
  building,
  nodeCount,
}: {
  building: boolean
  nodeCount: number
}) {
  const { fitView } = useReactFlow()
  const measured = useNodesInitialized()
  const seen = useRef(nodeCount)
  const due = useRef(false)
  useEffect(() => {
    if (building && nodeCount !== seen.current) due.current = true
    seen.current = nodeCount
    // The last nodes are measured only after the answer has ended.
    if (!measured || !due.current) return
    due.current = false
    void fitView({ ...FIT_VIEW_OPTIONS, duration: 300 })
  }, [building, measured, nodeCount, fitView])
  return null
}
