import { useId, useState, type ChangeEvent, type SubmitEvent } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, ShieldCheck } from 'lucide-react'
import type { ConfirmWays } from '@awaitstep/ir'
import { ApiError } from '../../lib/api-client'
import { authClient } from '../../lib/auth-client'
import { dashboardApi } from '../../lib/dashboard-api'
import { failureText, failureLine } from '../../lib/action-toast'
import { dashKeys } from '../../data/dashboard/keys'
import { useAuthStore } from '../../stores/auth-store'
import { useConfirmStore } from '../../stores/confirm-store'
import { Button } from '../ui/button'
import { CodeInput } from '../ui/code-input'
import { FormField } from '../ui/form-field'
import { Input } from '../ui/input'
import { ModalDialog } from '../ui/modal-dialog'
import { Tile } from '../ui/tile'
import { cleanCode, isAnotherPerson, looksLikeCode, passkeyProblem } from './second-step-format'

const FORM_ID = 'confirm-its-you'

function ConfirmForm({ ways }: { ways: ConfirmWays }) {
  const answer = useConfirmStore((s) => s.answer)
  const client = useQueryClient()
  const [code, setCode] = useState('')
  // The app's six digits by default; a recovery code is typed in a plain field.
  const [recovery, setRecovery] = useState(false)
  const captionId = useId()

  // Confirming can swap the session for a new one: the Sessions list names it.
  function confirmed() {
    void client.invalidateQueries({ queryKey: dashKeys.sessions() })
    answer(true)
  }

  // What went wrong is said in the dialog, which stays open: no toast.
  const withCode = useMutation({
    meta: { toast: { success: null, error: () => null } },
    mutationFn: (value: string) => dashboardApi.confirmWithCode(value),
    onSuccess: confirmed,
  })
  const withPasskey = useMutation({
    meta: { toast: { success: null, error: () => null } },
    // Answers whether the passkey was used: closing the browser's prompt is not an error.
    mutationFn: async (): Promise<boolean> => {
      const res = await authClient.signIn.passkey()
      if (!res.error) {
        // A passkey of another account signed that account in: nothing was
        // confirmed for this one, and the page must start over as them.
        const signedIn = (res.data as { user?: { id?: string } } | null)?.user?.id
        if (isAnotherPerson(useAuthStore.getState().user?.id, signedIn)) {
          window.location.assign('/dashboard')
          return false
        }
        return true
      }
      const problem = passkeyProblem(res.error, 'That passkey didn’t work. Try again.')
      if (problem === null) return false
      throw new ApiError(problem, res.error.status ?? 400)
    },
    onSuccess: (used) => {
      if (used) confirmed()
    },
  })
  const busy = withCode.isPending || withPasskey.isPending

  function handleOpenChange(open: boolean) {
    if (!open && !busy) answer(false)
  }

  function handleCancel() {
    answer(false)
  }

  function handleDigits(value: string) {
    withCode.reset()
    setCode(value)
  }

  function handleRecoveryCode(event: ChangeEvent<HTMLInputElement>) {
    handleDigits(event.target.value)
  }

  function handleSwitch() {
    handleDigits('')
    setRecovery(!recovery)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    if (!looksLikeCode(code) || busy) return
    withCode.mutate(cleanCode(code))
  }

  function handlePasskey() {
    withPasskey.mutate()
  }

  return (
    <ModalDialog
      open
      onOpenChange={handleOpenChange}
      size="sm"
      leading={
        <Tile tone="info">
          <ShieldCheck />
        </Tile>
      }
      title="Confirm it’s you"
      description="This change needs a quick check first."
      actions={
        <>
          <Button type="button" variant="ghost" onClick={handleCancel} disabled={busy}>
            Cancel
          </Button>
          {ways.authenticator && (
            <Button
              type="submit"
              form={FORM_ID}
              loading={withCode.isPending}
              disabled={!looksLikeCode(code) || withPasskey.isPending}
            >
              Confirm
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {ways.passkey && (
          <Button
            type="button"
            variant={ways.authenticator ? 'outline' : 'default'}
            className="w-full"
            onClick={handlePasskey}
            loading={withPasskey.isPending}
            disabled={withCode.isPending}
          >
            <KeyRound aria-hidden="true" />
            Use your passkey
          </Button>
        )}
        {withPasskey.error && (
          <p role="alert" className="text-2xs text-status-error">
            {failureLine(withPasskey.error, 'That passkey didn’t work. Try again.')}
          </p>
        )}
        {ways.authenticator && (
          <form id={FORM_ID} onSubmit={handleSubmit} className="flex flex-col gap-3">
            {recovery ? (
              <FormField
                label="Recovery code"
                error={failureText(withCode.error, 'Couldn’t check the code. Try again.')}
              >
                <Input
                  value={code}
                  onChange={handleRecoveryCode}
                  autoComplete="off"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={12}
                  className="font-mono tracking-widest"
                  autoFocus
                />
              </FormField>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <CodeInput
                  value={code}
                  onChange={handleDigits}
                  aria-label="Code from your authenticator app"
                  aria-describedby={captionId}
                  aria-invalid={withCode.error ? true : undefined}
                  autoFocus
                />
                <p
                  id={captionId}
                  role={withCode.error ? 'alert' : undefined}
                  className={
                    withCode.error ? 'text-2xs text-status-error' : 'text-2xs text-muted-foreground'
                  }
                >
                  {failureText(withCode.error, 'Couldn’t check the code. Try again.') ??
                    'Code from your authenticator app'}
                </p>
              </div>
            )}
            <Button
              type="button"
              variant="link"
              size="sm"
              className="self-center"
              onClick={handleSwitch}
              disabled={busy}
            >
              {recovery ? 'Use a code from the app' : 'Use a recovery code'}
            </Button>
          </form>
        )}
      </div>
    </ModalDialog>
  )
}

/**
 * "Confirm it's you": opens when a sensitive change is refused until the
 * person confirms with their authenticator app or passkey. The request that
 * was refused waits on the answer and is sent again (`confirm-gate`).
 */
export function ConfirmItsYou() {
  const asking = useConfirmStore((s) => s.asking)
  // Mounted per question, so each one starts with an empty field.
  return asking ? <ConfirmForm ways={asking} /> : null
}
