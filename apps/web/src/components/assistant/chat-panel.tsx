import type { AnimationEventHandler } from 'react'
import { useShallow } from 'zustand/react/shallow'
import type { AssistantCodePiece, AssistantProposedDraft } from '@awaitstep/ir'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { sendable } from '../../lib/assistant/code-pieces'
import { messageKey } from '../../lib/assistant/kept-message'
import { waitingOf } from '../../lib/assistant/proposals'
import { cannotSend } from '../../lib/assistant/words'
import { useAssistantCodeStore } from '../../stores/assistant-code-store'
import { useWorkflowStore } from '../../stores/workflow-store'
import { CantSendNotice } from './cant-send'
import { ChatThread } from './chat-thread'
import { FirstQuestion } from './first-question'
import { LeftChanges } from './left-changes'
import { PanelFrame, PanelScroll } from './panel-frame'
import { QuestionBox } from './question-box'
import { ChatProvider, type ChatState } from './use-chat'
import { useDraft } from './use-draft'

const NO_PIECES: AssistantCodePiece[] = []

interface ChatPanelProps {
  chat: ChatState
  /** Steppy's changes that wait in this workflow. */
  proposed: AssistantProposedDraft | null
  className: string
  /** It was opened by a press: the next thing typed is for it. */
  autoFocus: boolean
  closing: boolean
  onMoved: AnimationEventHandler
  move: { beside: boolean; onMove: () => void }
  onClose: () => void
}

/** The Assistant in the editor, about the workflow that is open. */
export function ChatPanel({ chat, proposed, autoFocus, ...frame }: ChatPanelProps) {
  const { live, working } = chat
  const { org } = chat.place
  const draft = useDraft(messageKey(org, chat.workflowId ?? undefined))
  const status = useAssistantStatus(org).data
  const { name, empty } = useWorkflowStore(
    useShallow((s) => ({ name: s.metadata.name, empty: s.nodes.length === 0 })),
  )
  const reason = cannotSend(status)
  const started = chat.chatId !== null || live !== null || chat.refused !== null

  const about = chat.workflowId!
  const pieces = useAssistantCodeStore((s) => s.pieces[about]) ?? NO_PIECES
  const added = useAssistantCodeStore((s) => s.added)

  // They may come from a chat that is gone, or has made way for this one.
  const known = chat.chatId === null ? live === null : chat.chat !== undefined
  const shown = chat.chat?.proposals.some(
    (proposal) => proposal.workflowId === about && waitingOf(proposal).length > 0,
  )
  const left = known && !working && !shown ? proposed : null

  async function handleSend() {
    const code = useAssistantCodeStore.getState().take(about)
    const sent = await draft.send(chat, sendable(code))
    if (sent === 'held') useAssistantCodeStore.getState().putBack(about, code)
  }

  function handleRemovePiece(piece: AssistantCodePiece) {
    useAssistantCodeStore.getState().remove(about, piece)
  }

  function placeholder() {
    if (started) return 'Continue your chat'
    return empty ? undefined : 'Send a Slack message when it fails'
  }

  return (
    <PanelFrame {...frame}>
      {status && reason && !started && !left ? (
        <CantSendNotice org={org} status={status} reason={reason} />
      ) : (
        <ChatProvider value={chat}>
          {started ? (
            <PanelScroll>
              <ChatThread />
            </PanelScroll>
          ) : (
            <FirstQuestion {...(!empty && { question: 'What should we change?', about: name })} />
          )}
          <div className="flex shrink-0 flex-col gap-2 p-4 pt-2">
            {left && <LeftChanges draft={left} workflowId={about} workflowName={name} />}
            {chat.heldBack && (
              <p role="alert" className="px-1 text-xs text-status-error">
                Not sent, because your changes couldn’t be saved. Fix that first, then send it
                again.
              </p>
            )}
            {chat.replacing && (
              <p className="px-1 text-xs text-muted-foreground">
                Your first message deletes the old chat.
              </p>
            )}
            {status && (
              <QuestionBox
                org={org}
                status={status}
                draft={draft}
                mentions={{ place: chat.place, workflowId: about, inEditor: true }}
                code={{ pieces, onRemove: handleRemovePiece }}
                focusOn={pieces.length > 0 ? added : 0}
                busy={working}
                onSend={handleSend}
                onStop={live ? chat.stop : undefined}
                stopping={live?.stopping}
                placeholder={placeholder()}
                autoFocus={autoFocus}
                tokens={chat.chat?.tokens}
              />
            )}
          </div>
        </ChatProvider>
      )}
    </PanelFrame>
  )
}
