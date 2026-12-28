import { useState } from 'react'
import type { AssistantReason } from '@awaitstep/ir'
import { useAssistantStatus } from '../../data/dashboard/assistant-chats'
import { organizationModel } from '../../lib/assistant/model-home'
import { cannotSend, problemWords } from '../../lib/assistant/words'
import { orgSettingsPath } from '../../lib/dashboard-paths'
import { useModelPickStore } from '../../stores/model-pick-store'
import { Button } from '../ui/button'
import { ShellLink } from '../ui/shell-link'
import { ModelDialog } from './model-dialog'
import { ProblemCard } from './problem-card'
import { useThisChat } from './use-chat'

interface ChatProblemProps {
  reason: Exclude<AssistantReason, 'stopped'>
  /** The provider that refused, where the answer named it. */
  providerName?: string
  /** The message changed a workflow before this. */
  changed?: boolean
  /** Asks the same again. */
  onAgain: () => void
}

/** Why there is no answer, in words of our own, and the way on for this person. */
export function ChatProblem({ reason, providerName, changed = false, onAgain }: ChatProblemProps) {
  const { place, onNewChat } = useThisChat()
  const { data } = useAssistantStatus(place.org)
  const [connecting, setConnecting] = useState(false)
  const { title, line, fix, button } = problemWords(reason, { status: data, providerName, changed })

  function handleConnect() {
    setConnecting(true)
  }

  function handleConnected(id?: string) {
    if (id) useModelPickStore.getState().pick(place.org, { id })
    onAgain()
  }

  function handleClose() {
    setConnecting(false)
  }

  let action
  if (fix === 'settings') {
    action = (
      <Button asChild size="xs" variant="outline">
        <ShellLink href={orgSettingsPath(place.org, 'assistant')}>{button}</ShellLink>
      </Button>
    )
  } else if (fix) {
    const press = { connect: handleConnect, continue: onAgain, 'new-chat': onNewChat }[fix]
    action = press && (
      <Button type="button" size="xs" variant="outline" onClick={press}>
        {button}
      </Button>
    )
  }

  // Said where the message box was, for as long as it lasts.
  if ((reason === 'provider-off' || reason === 'no-model') && cannotSend(data)) return null
  return (
    <>
      <ProblemCard title={title} line={line} action={action} />
      {connecting && (
        <ModelDialog
          home={organizationModel(place.org)}
          model={null}
          short
          submitLabel="Connect and build"
          onSaved={handleConnected}
          onClose={handleClose}
        />
      )}
    </>
  )
}
