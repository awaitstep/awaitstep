import { useState, type SubmitEvent } from 'react'
import { useTurnOffAuthenticator } from '../../data/dashboard/second-step'
import { AuthenticatorFields } from '../second-step/authenticator-fields'
import { RecoveryCodes } from '../second-step/recovery-codes'
import { useAuthenticatorFlow } from '../second-step/use-authenticator-flow'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { ConfirmDialog } from '../ui/confirm-dialog'
import { ModalDialog } from '../ui/modal-dialog'

const SETUP_FORM_ID = 'authenticator-setup'

/**
 * "Turn on": the QR code and a code from the app, then the recovery codes.
 * The dialog outlives the button: the account says "on" as soon as the code
 * is right, while the codes still have to be kept.
 */
function TurnOnAuthenticator({ on }: { on: boolean }) {
  const flow = useAuthenticatorFlow()
  const [open, setOpen] = useState(false)

  function handleStart() {
    flow.begin(() => setOpen(true))
  }

  function handleClose() {
    setOpen(false)
  }

  // Once it is on, the codes must be kept before the dialog goes.
  function handleOpenChange(next: boolean) {
    if (!next && flow.on && !flow.saved) return
    setOpen(next)
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault()
    flow.submit()
  }

  return (
    <>
      {!on && (
        <Button type="button" size="sm" onClick={handleStart} loading={flow.starting}>
          Turn on
        </Button>
      )}
      {flow.setup && (
        <ModalDialog
          open={open}
          onOpenChange={handleOpenChange}
          size="sm"
          title={flow.on ? 'Save your recovery codes' : 'Scan this with your authenticator app'}
          description={
            flow.on
              ? 'Eight codes, each works once. Use one when you don’t have your app.'
              : 'Then enter the 6-digit code it shows.'
          }
          actions={
            flow.on ? (
              <Button type="button" onClick={handleClose} disabled={!flow.saved}>
                Done
              </Button>
            ) : (
              <>
                <Button type="button" variant="ghost" onClick={handleClose}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form={SETUP_FORM_ID}
                  loading={flow.submitting}
                  disabled={!flow.canSubmit}
                >
                  Turn on
                </Button>
              </>
            )
          }
        >
          {flow.on ? (
            <RecoveryCodes
              codes={flow.setup.recoveryCodes}
              saved={flow.saved}
              onSavedChange={flow.setSaved}
            />
          ) : (
            <form id={SETUP_FORM_ID} onSubmit={handleSubmit}>
              <AuthenticatorFields
                totpURI={flow.setup.totpURI}
                code={flow.code}
                onCodeChange={flow.changeCode}
                error={flow.codeError}
              />
            </form>
          )}
        </ModalDialog>
      )}
    </>
  )
}

function TurnOffAuthenticator() {
  const turnOff = useTurnOffAuthenticator()
  const [asking, setAsking] = useState(false)

  function handleAsk() {
    setAsking(true)
  }

  function handleConfirm() {
    turnOff.mutate(undefined, { onSettled: () => setAsking(false) })
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={handleAsk}>
        Turn off
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="Turn off the authenticator app?"
        description="Its codes and your recovery codes stop working."
        confirmLabel="Turn off"
        onConfirm={handleConfirm}
        loading={turnOff.isPending}
      />
    </>
  )
}

/**
 * The authenticator app's row actions: "Turn on", or once it is on the badge
 * and "Turn off". Recovery codes are shown once, as it is turned on; new ones
 * mean turning it off and on again. The turn-on dialog stays mounted
 * across that change, so its recovery codes are not lost.
 */
export function AuthenticatorActions({ on }: { on: boolean }) {
  return (
    <>
      {on && (
        <>
          <Badge variant="success">On</Badge>
          <TurnOffAuthenticator />
        </>
      )}
      <TurnOnAuthenticator on={on} />
    </>
  )
}
