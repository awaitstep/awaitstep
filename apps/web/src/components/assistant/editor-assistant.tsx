import { useState, type AnimationEvent } from 'react'
import type { AssistantProposedChange } from '@awaitstep/ir'
import { useItemSlugs } from '../../contexts/editor-scope-context'
import { useAssistantChat } from '../../data/dashboard/assistant-chats'
import { ApiError } from '../../lib/api-client'
import { cn } from '../../lib/utils'
import { useAssistantStore } from '../../stores/assistant-store'
import { useAssistantViewStore } from '../../stores/assistant-view-store'
import { AssistantButton } from './assistant-button'
import { ChatPanel } from './chat-panel'
import { panelMotion, type Motion } from './panel-motion'
import { useChat } from './use-chat'
import type { EditorChat } from './use-editor-chat'

/** On a phone it takes the whole page, wherever it sits otherwise. */
const SIDE_CLASS =
  'w-[400px] shrink-0 border-l max-[900px]:absolute max-[900px]:inset-0 max-[900px]:z-40 max-[900px]:w-full max-[900px]:border-l-0'
const CORNER_CLASS =
  'absolute max-md:inset-0 max-md:z-40 md:z-30 md:w-[400px] md:origin-bottom-right md:overflow-hidden md:rounded-xl md:border md:shadow-2xl'

interface EditorAssistantProps {
  assistant: EditorChat
  workflowId: string
  /** The canvas is on the page, not the code. */
  onCanvas?: boolean
  unsaved: boolean
  /** Saves what is open; false when it couldn't be. */
  onSave: () => Promise<boolean>
  /** Shows a change of the workflow on the page. */
  onShow: (change: AssistantProposedChange) => void
  /** Where the round button sits, in the editor's middle row. */
  buttonClassName: string
  /** Where the chat sits in the corner, and how high it may be. */
  cornerClassName: string
}

/** The Assistant in the editor: its button, and the workflow's chat in the corner or at the side. */
export function EditorAssistant(props: EditorAssistantProps) {
  const { assistant, unsaved, buttonClassName } = props
  const { open, beside, building, onOpen } = assistant
  const [motion, setMotion] = useState<Motion>('still')
  const opening = open && motion === 'opening'

  function handleOpen() {
    // At the side the workflow makes room: nothing comes from the corner.
    setMotion(useAssistantViewStore.getState().side ? 'opened' : 'opening')
    onOpen?.()
  }

  function handleGone() {
    setMotion('opened')
  }

  function handleClose() {
    if (beside) handleClosed()
    else setMotion('closing')
  }

  function handleClosed() {
    setMotion('closed')
    assistant.close()
  }

  return (
    <>
      {open && (
        <EditorChatPanel
          // Another workflow in the same place on the page has its own chat and typed message.
          key={props.workflowId}
          {...props}
          unsaved={unsaved}
          motion={motion}
          onClose={handleClose}
          onClosed={handleClosed}
        />
      )}
      {onOpen && (!open || opening) && (
        <AssistantButton
          className={cn('absolute', buttonClassName)}
          motion={motion}
          mood={building ? 'work' : 'waiting'}
          onOpen={handleOpen}
          onGone={handleGone}
        />
      )}
    </>
  )
}

/** One element in both places, so moving it keeps what was typed and what is being sent. */
function EditorChatPanel({
  assistant,
  workflowId,
  onCanvas = false,
  unsaved,
  onSave,
  onShow,
  cornerClassName,
  motion,
  onClose,
  onClosed,
}: EditorAssistantProps & { motion: Motion; onClose: () => void; onClosed: () => void }) {
  const place = useItemSlugs()
  const move = useAssistantViewStore((s) => s.move)
  const { beside } = assistant
  const closing = motion === 'closing'

  // What is drawn or written is saved before it is asked about.
  async function handleBeforeSend() {
    return !unsaved || onSave()
  }

  // What moves inside it ends here too.
  function handleMoved(event: AnimationEvent) {
    if (event.target === event.currentTarget && closing) onClosed()
  }

  const { chatId: named, latest } = assistant
  const live = useAssistantStore((s) => named !== null && s.answers[named] !== undefined)
  const { error } = useAssistantChat(place.org, named, live)
  // The link's chat was deleted: the one there is now, or a new one.
  const gone = error instanceof ApiError && error.status === 404
  const other = latest === named ? null : latest

  const chat = useChat({
    place,
    chatId: gone ? other : named,
    workflowId,
    onCanvas,
    unsaved,
    beforeSend: handleBeforeSend,
    onStarted: assistant.openChat,
    onNewChat: assistant.startNew,
    onShow,
    replaces: assistant.latest,
  })
  return (
    <ChatPanel
      chat={chat}
      proposed={assistant.proposed}
      className={beside ? SIDE_CLASS : cn(CORNER_CLASS, cornerClassName, panelMotion(motion))}
      autoFocus={motion !== 'still'}
      closing={closing}
      onMoved={handleMoved}
      move={{ beside, onMove: move }}
      onClose={onClose}
    />
  )
}
