import { useState, type ReactNode } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { organizationModel } from '../../lib/assistant/model-home'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { MessageBox } from './message-box'
import { ModelDialog } from './model-dialog'
import { OrganizationModelDialog } from './organization-model-dialog'

interface FirstQuestionProps {
  org: string
  status: AssistantStatus
  draft: { text: string; change: (text: string) => void }
  busy: boolean
  /** Sends the draft; asked only once there is a model to answer it. */
  onSend: () => void
  onStop?: () => void
  stopping?: boolean
  /** What was said so far, in place of the question. */
  said?: ReactNode
  /** In the box, before the model: where to build. */
  where?: ReactNode
  /** Under the box: the way without the Assistant. */
  children?: ReactNode
}

/** "What are you building today?" and one box. Without a model, sending connects one first. */
export function FirstQuestion({
  org,
  status,
  draft,
  busy,
  onSend,
  onStop,
  stopping,
  said,
  where,
  children,
}: FirstQuestionProps) {
  const [connecting, setConnecting] = useState(false)
  const [editing, setEditing] = useState(false)
  const askFirst = !status.provider && !status.canManage

  function handleSend() {
    if (status.provider) onSend()
    else if (status.canManage) setConnecting(true)
  }

  function handleEditModel() {
    setEditing(true)
  }

  function handleCloseDialog() {
    setConnecting(false)
    setEditing(false)
  }

  return (
    <section className="mx-auto flex min-h-[60vh] w-full max-w-[680px] flex-col justify-center gap-8">
      {said || (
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
          onStop={onStop}
          stopping={stopping}
          busy={busy || askFirst}
          choices={
            (where || status.canManage) && (
              <>
                {where}
                {status.canManage && <ModelButton model={status.model} onClick={handleEditModel} />}
              </>
            )
          }
          placeholder="Wait 3 days for a payment, then send a reminder"
        />
        {askFirst && (
          <p className="text-center text-sm text-muted-foreground">
            {status.askName ?? 'An organization owner'} needs to connect a model first.
          </p>
        )}
        {children}
      </div>
      {connecting && (
        <ModelDialog
          home={organizationModel(org)}
          model={null}
          short
          submitLabel="Connect and build"
          onSaved={onSend}
          onClose={handleCloseDialog}
        />
      )}
      {editing && <OrganizationModelDialog org={org} onClose={handleCloseDialog} />}
    </section>
  )
}

function ModelButton({ model, onClick }: { model: string | null; onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={onClick}
      aria-label={model ? `Edit the model: ${model}` : undefined}
      className={cn('min-w-0 px-2 font-normal', model && 'text-muted-foreground')}
    >
      <span className="truncate">{model ?? 'Connect a model'}</span>
    </Button>
  )
}
