import { useState, type ReactNode } from 'react'
import type { AssistantChatTokens, AssistantCodePiece, AssistantStatus } from '@awaitstep/ir'
import type { MentionSource } from '../../data/dashboard/assistant-mentions'
import { organizationModel } from '../../lib/assistant/model-home'
import { cannotSend } from '../../lib/assistant/words'
import { useModelPickStore } from '../../stores/model-pick-store'
import { CantSendCard } from './cant-send'
import { ChatTokens } from './chat-tokens'
import { CodeTags } from './code-tags'
import { MessageBox } from './message-box'
import { ModelDialog } from './model-dialog'
import { ModelMenu, showsModelMenu } from './model-menu'
import type { Draft } from './use-draft'

export interface QuestionBoxProps {
  org: string
  status: AssistantStatus
  draft: Pick<Draft, 'text' | 'change' | 'picked' | 'pick'>
  /** What the message can point to; absent where there is nothing yet. */
  mentions?: MentionSource
  /** The code it goes with. */
  code?: { pieces: readonly AssistantCodePiece[]; onRemove: (piece: AssistantCodePiece) => void }
  /** Changes when the box should take the keyboard. */
  focusOn?: number
  busy: boolean
  /** Sends the draft; asked only once there is a model to answer it. */
  onSend: () => void
  onStop?: () => void
  stopping?: boolean
  placeholder?: string
  autoFocus?: boolean
  /** In the box, before the model: where to build. */
  where?: ReactNode
  /** What the chat used so far. */
  tokens?: AssistantChatTokens | null
}

/** The message box, with the model in it. Without one, sending connects it first; who can't send sees why in its place. */
export function QuestionBox({
  org,
  status,
  draft,
  mentions,
  code,
  focusOn,
  busy,
  onSend,
  onStop,
  stopping,
  placeholder = 'Wait 3 days for a payment, then send a reminder',
  autoFocus = true,
  where,
  tokens,
}: QuestionBoxProps) {
  const [connecting, setConnecting] = useState(false)
  const connected = status.models.length > 0
  const reason = cannotSend(status)

  function handleSend() {
    if (connected) onSend()
    else setConnecting(true)
  }

  function handleConnected(id?: string) {
    if (id) useModelPickStore.getState().pick(org, { id })
    onSend()
  }

  function handleCloseDialog() {
    setConnecting(false)
  }

  // An answer still being written can be stopped.
  if (reason && !onStop) return <CantSendCard org={org} status={status} reason={reason} />
  return (
    <>
      <MessageBox
        autoFocus={autoFocus}
        value={draft.text}
        onChange={draft.change}
        picked={draft.picked}
        onPick={draft.pick}
        mentions={mentions ?? null}
        about={code && <CodeTags pieces={code.pieces} onRemove={code.onRemove} />}
        focusOn={focusOn}
        onSend={handleSend}
        onStop={onStop}
        stopping={stopping}
        busy={busy}
        choices={
          (where || showsModelMenu(status)) && (
            <>
              {where}
              {showsModelMenu(status) && <ModelMenu org={org} status={status} />}
            </>
          )
        }
        aside={tokens && <ChatTokens tokens={tokens} />}
        placeholder={placeholder}
      />
      {connecting && (
        <ModelDialog
          home={organizationModel(org)}
          model={null}
          short
          submitLabel="Connect and build"
          onSaved={handleConnected}
          onClose={handleCloseDialog}
        />
      )}
    </>
  )
}
