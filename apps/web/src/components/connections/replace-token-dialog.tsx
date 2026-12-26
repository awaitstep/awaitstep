import { useId, useState, type SubmitEvent } from 'react'
import { KeyRound } from 'lucide-react'
import { ApiError } from '../../lib/api-client'
import { upstreamLine } from '../../lib/action-toast'
import { Button } from '../ui/button'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { ModalDialog } from '../ui/modal-dialog'
import { Tile } from '../ui/tile'

export interface ReplacedToken {
  token: string
  /** Asked for only when the account's saved credentials can't be read. */
  accountId?: string
}

interface ReplaceTokenDialogProps {
  name: string
  description: string
  /** The save's error; one naming the account ID field brings up that field. */
  error: Error | null
  pending: boolean
  onSubmit: (value: ReplacedToken) => void
  onClose: () => void
}

/** Replace token. Shows an account ID field when the server says it lost the account (credentials it can't read). */
export function ReplaceTokenDialog({
  name,
  description,
  error,
  pending,
  onSubmit,
  onClose,
}: ReplaceTokenDialogProps) {
  const formId = useId()
  const [token, setToken] = useState('')
  const [accountId, setAccountId] = useState('')
  const field = error instanceof ApiError ? error.field : undefined
  const replaceError = error ? upstreamLine(error, 'Couldn’t replace the token.') : undefined
  const asksAccount = field === 'accountId' || accountId !== ''

  function handleOpenChange(open: boolean) {
    if (!open) onClose()
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    onSubmit({ token, ...(asksAccount && { accountId: accountId.trim() }) })
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="warn" size="lg">
          <KeyRound />
        </Tile>
      }
      title={`Replace the token for ${name}`}
      description={description}
      actions={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            Replace token
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col gap-4">
        {asksAccount && (
          <FormField
            label="Account ID"
            hint="Your Cloudflare account’s ID, from its dashboard."
            error={field === 'accountId' ? replaceError : undefined}
          >
            <Input
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="font-mono"
              autoFocus
            />
          </FormField>
        )}
        <FormField
          label="API token"
          hint="Encrypted when saved. You won’t see it again."
          error={field === 'accountId' ? undefined : replaceError}
        >
          <Input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            className="font-mono"
            autoFocus={!asksAccount}
          />
        </FormField>
      </form>
    </ModalDialog>
  )
}
