import { useId, useState, type SubmitEvent } from 'react'
import { TriangleAlert } from 'lucide-react'
import { format } from 'date-fns'
import { useRegenerateKey } from '../../data/dashboard/api-keys'
import { failureLine } from '../../lib/action-toast'
import type { KeySlugs } from '../../lib/dashboard-api'
import type { ApiKey, CreatedKey, KeyExpiry } from '../../types/dashboard/api-keys'
import { Banner } from '../ui/banner'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { KeySecretDialog } from './key-secret-dialog'
import { ExpiryField } from './parts/expiry-field'
import { GrantSummary } from './parts/grant-summary'
import { expiryOf, sameExpiry } from './parts/key-expiry'
import { isExpired, lastUsedSentence } from './parts/key-format'

interface RegenerateKeyDialogProps {
  /** Where the key is managed: the page it opened from. */
  slugs: KeySlugs
  apiKey: ApiKey
  onClose: () => void
  onCloseAutoFocus?: (event: Event) => void
}

/**
 * "Regenerate CI deploys?": a new secret with the same access, shown once. A
 * working key keeps its expiry unless another is picked; an expired one gets a new one.
 */
export function RegenerateKeyDialog({
  slugs,
  apiKey,
  onClose,
  onCloseAutoFocus,
}: RegenerateKeyDialogProps) {
  const formId = useId()
  const regenerate = useRegenerateKey(slugs)
  // Read once: a key that expires while the dialog is open doesn't change it under the reader.
  const [current] = useState(() =>
    isExpired(apiKey.expiresAt) ? null : expiryOf(apiKey.expiresAt),
  )
  const [expires, setExpires] = useState<KeyExpiry>(current ?? '30d')
  const [created, setCreated] = useState<CreatedKey | null>(null)
  // Set in the submit itself: the mutation says it is pending a moment later, and a close in between loses the key.
  const [sending, setSending] = useState(false)

  function handleExpires(next: KeyExpiry) {
    setExpires(next)
    regenerate.reset()
  }

  function handleSettled() {
    setSending(false)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    setSending(true)
    const kept = current !== null && sameExpiry(expires, current)
    regenerate.mutate(
      { key: apiKey, expires: kept ? undefined : expires },
      { onSuccess: setCreated, onSettled: handleSettled },
    )
  }

  return (
    <KeySecretDialog
      title={created ? `${apiKey.name} has a new key` : `Regenerate ${apiKey.name}?`}
      description={
        created
          ? 'The old key no longer works. Update the apps that use it.'
          : 'You get a new key with the same access.'
      }
      size="md"
      actions={
        <>
          <Button type="button" variant="outline" disabled={sending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={sending}>
            Regenerate key
          </Button>
        </>
      }
      busy={sending}
      created={created}
      secretLabel="Your new access key"
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4">
        {regenerate.error && (
          <Banner tone="warn">
            {failureLine(regenerate.error, 'Couldn’t regenerate the key.')}
          </Banner>
        )}
        {current === null && apiKey.expiresAt ? (
          <p className="text-sm text-muted-foreground">
            This key expired on {format(new Date(apiKey.expiresAt), 'MMM d, yyyy')}.
          </p>
        ) : (
          <p className="flex gap-2.5 rounded bg-tone-warn px-3.5 py-3 text-sm leading-relaxed text-foreground/90">
            <TriangleAlert
              className="mt-0.5 size-4 shrink-0 text-status-warning"
              aria-hidden="true"
            />
            <span>
              <code className="font-mono text-xs">{apiKey.prefix}</code> stops working right away.{' '}
              {lastUsedSentence(apiKey.lastUsedAt)}
            </span>
          </p>
        )}
        {!apiKey.mine && (
          <p className="text-sm text-muted-foreground">
            The new key is yours. It stops working if you lose access to these places.
          </p>
        )}
        <FormField label="Expires">
          <ExpiryField value={expires} current={current ?? undefined} onChange={handleExpires} />
        </FormField>
        <GrantSummary level={apiKey.level} value={apiKey.permissions} />
      </form>
    </KeySecretDialog>
  )
}
