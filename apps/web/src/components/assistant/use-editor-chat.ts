import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { AssistantProposedDraft } from '@awaitstep/ir'
import { useEditorAccess, useItemSlugs } from '../../contexts/editor-scope-context'
import { useAssistantChat, useChatAbout } from '../../data/dashboard/assistant-chats'
import { useProposedDraft } from '../../data/dashboard/assistant-proposals'
import { dashKeys } from '../../data/dashboard/keys'
import { useSteppyTest, type AskedTest } from '../../hooks/use-steppy-test'
import { useFeatureOn } from '../../lib/feature-switches'
import type { EditorSearch } from '../../lib/workflows/surfaces'
import { chatAbout, useAssistantStore } from '../../stores/assistant-store'
import { useAssistantViewStore } from '../../stores/assistant-view-store'
import { useWorkflowStore } from '../../stores/workflow-store'

/** The panel on a new chat, in the editor's URL. */
const NEW_CHAT = 'new'

export interface EditorChat {
  open: boolean
  /** It stands beside the workflow and takes room from it, instead of over its corner. */
  beside: boolean
  /** The chat it shows; null for a new one. */
  chatId: string | null
  /** The chat this workflow has: a new one takes its place. */
  latest: string | null
  /** The Assistant is changing this workflow: here it only shows. */
  building: boolean
  /** Its test of this workflow goes on, while the chat is open: here it only shows. */
  testing: boolean
  /** That test was asked for and hasn't answered yet. */
  asked: AskedTest | null
  /** Changes of Steppy wait for this person's Keep or Discard. */
  waiting: boolean
  /** The workflow with those laid over it, while the chat is open: what the page shows. */
  proposed: AssistantProposedDraft | null
  /** Opens the workflow's chat, a new one if it has none; null where there is no chat to have. */
  onOpen: (() => void) | null
  openChat: (id: string) => void
  startNew: () => void
  close: () => void
}

/** The workflow's chat in the editor, on the canvas and in Code, from the URL's `?chat=`. */
export function useEditorChat({
  workflowId,
  isNew = false,
  chatParam,
}: {
  workflowId: string
  isNew?: boolean
  chatParam: string | undefined
}): EditorChat {
  const { org } = useItemSlugs()
  const { canEdit } = useEditorAccess()
  const navigate = useNavigate()
  const client = useQueryClient()
  const on = useFeatureOn('assistant') && !isNew
  const about = useChatAbout(org, workflowId, on).data
  const side = useAssistantViewStore((s) => s.side)
  const hidden = !on || about?.off === true
  const open = !hidden && chatParam !== undefined
  const building = useAssistantStore((s) =>
    Object.values(s.answers).some((answer) => answer.workflowIds.includes(workflowId)),
  )
  // One begun on another page may not be known as this workflow's yet.
  const answering = useAssistantStore((s) => chatAbout(s.answers, workflowId))
  const latest = answering ?? about?.chatId ?? null

  const waiting = !hidden && canEdit && about?.waiting === true
  // The store's: a save moves it at once.
  const graphHash = useWorkflowStore((s) => s.graphHash)
  const laysOver = open && canEdit && (waiting || building)
  const proposed = useProposedDraft(org, workflowId, graphHash, laysOver && graphHash !== null)

  const chatId = !open || chatParam === NEW_CHAT ? null : chatParam
  const live = useAssistantStore((s) => chatId !== null && s.answers[chatId] !== undefined)
  // The read the chat itself makes.
  const chat = useAssistantChat(org, chatId, live).data
  const { testing, asked } = useSteppyTest(live ? undefined : chat, chatId, workflowId)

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

  function startNew() {
    show(NEW_CHAT)
  }

  function handleOpen() {
    show(latest ?? NEW_CHAT)
  }

  // Who may only view the workflow goes on with a chat, and begins none.
  const canOpen = !hidden && about !== undefined && (canEdit || latest !== null)
  return {
    open,
    beside: open && side,
    chatId: chatParam === undefined || chatParam === NEW_CHAT ? null : chatParam,
    latest,
    building,
    testing,
    asked,
    waiting,
    proposed,
    onOpen: canOpen ? handleOpen : null,
    openChat: show,
    startNew,
    close,
  }
}
