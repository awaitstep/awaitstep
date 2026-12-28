import { useState, type ReactNode } from 'react'
import type { AssistantStatus } from '@awaitstep/ir'
import { organizationModel } from '../../lib/assistant/model-home'
import { problemWords } from '../../lib/assistant/words'
import { orgSettingsPath } from '../../lib/dashboard-paths'
import { useModelPickStore } from '../../stores/model-pick-store'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { MessageBox } from './message-box'
import { ModelDialog } from './model-dialog'
import { ModelMenu, showsModelMenu } from './model-menu'
import { ProblemCard } from './problem-card'

export interface QuestionBoxProps {
  org: string
  status: AssistantStatus
  draft: { text: string; change: (text: string) => void }
  busy: boolean
  /** Sends the draft; asked only once there is a model to answer it. */
  onSend: () => void
  onStop?: () => void
  stopping?: boolean
  /** In the box, before the model: where to build. */
  where?: ReactNode
}

/** The box outside the editor, with the model in it. Without one, sending connects it first. */
export function QuestionBox({
  org,
  status,
  draft,
  busy,
  onSend,
  onStop,
  stopping,
  where,
}: QuestionBoxProps) {
  const [connecting, setConnecting] = useState(false)
  const connected = status.models.length > 0
  const { providersOff } = status
  const askFirst = !connected && !status.canManage && !providersOff

  function handleSend() {
    if (connected) onSend()
    else if (status.canManage) setConnecting(true)
  }

  function handleConnected(id?: string) {
    if (id) useModelPickStore.getState().pick(org, { id })
    onSend()
  }

  function handleCloseDialog() {
    setConnecting(false)
  }

  return (
    <>
      <MessageBox
        autoFocus
        value={draft.text}
        onChange={draft.change}
        onSend={handleSend}
        onStop={onStop}
        stopping={stopping}
        busy={busy || askFirst || providersOff}
        choices={
          (where || showsModelMenu(status)) && (
            <>
              {where}
              {showsModelMenu(status) && <ModelMenu org={org} status={status} />}
            </>
          )
        }
        placeholder="Wait 3 days for a payment, then send a reminder"
      />
      {providersOff && <ProvidersOff org={org} status={status} />}
      {askFirst && (
        <p className="text-center text-sm text-muted-foreground">
          {status.askName ?? 'An organization owner'} needs to connect a model first.
        </p>
      )}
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

/** Nothing can answer until a provider is on again. */
function ProvidersOff({ org, status }: { org: string; status: AssistantStatus }) {
  const { title, line, button } = problemWords('provider-off', { status, changed: false })
  return (
    <ProblemCard
      title={title}
      line={line}
      action={
        button && (
          <Button asChild size="sm" variant="outline">
            <ShellLink href={orgSettingsPath(org, 'assistant')}>{button}</ShellLink>
          </Button>
        )
      }
    />
  )
}
