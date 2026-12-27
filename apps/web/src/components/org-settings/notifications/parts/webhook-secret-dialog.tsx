import { useState } from 'react'
import { Check } from 'lucide-react'
import { useTestChannel } from '../../../../data/dashboard/notification-channels'
import type { ChannelHome } from '../../../../lib/channel-home'
import { Button } from '../../../ui/button'
import { ModalDialog } from '../../../ui/modal-dialog'
import { SecretReveal } from '../../../ui/secret-reveal'
import { Tile } from '../../../ui/tile'
import { TestResult } from './test-result'
import { UncopiedSecretDialog } from './uncopied-secret-dialog'

export interface WebhookSecret {
  id: string
  name: string
  host: string | null
  signingSecret: string
}

/** A webhook is added, or saved anew: its signing secret, shown once. Closing it uncopied asks first. */
export function WebhookSecretDialog({
  home,
  webhook,
  title,
  onClose,
}: {
  home: ChannelHome
  webhook: WebhookSecret
  title: string
  onClose: () => void
}) {
  const test = useTestChannel(home)
  const [copied, setCopied] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)

  function handleClose() {
    if (copied) onClose()
    else setConfirmClose(true)
  }

  function handleOpenChange(open: boolean) {
    if (!open) handleClose()
  }

  function handleTest() {
    test.mutate({ id: webhook.id })
  }

  function handleCopied() {
    setCopied(true)
  }

  return (
    <>
      <ModalDialog
        open
        onOpenChange={handleOpenChange}
        size="md"
        leading={
          <Tile tone="ok" size="lg">
            <Check />
          </Tile>
        }
        title={title}
        description={webhook.host ? `Webhook to ${webhook.host}` : undefined}
        footerStart={
          <Button type="button" variant="outline" disabled={test.isPending} onClick={handleTest}>
            {test.isPending ? 'Sending' : 'Send test'}
          </Button>
        }
        actions={
          <Button type="button" onClick={handleClose}>
            Done
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          <SecretReveal
            label="Signing secret"
            value={webhook.signingSecret}
            warning="Copy it now. You won’t see it again."
            onCopied={handleCopied}
          >
            <p className="text-xs text-muted-foreground">
              Your receiver uses it to check a message came from AwaitStep.
            </p>
          </SecretReveal>
          <TestResult outcome={test.data} />
        </div>
      </ModalDialog>
      {confirmClose && <UncopiedSecretDialog onOpenChange={setConfirmClose} onConfirm={onClose} />}
    </>
  )
}
