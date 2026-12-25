import { useState, type SubmitEvent } from 'react'
import { ArrowRight, Check, KeyRound, Smartphone } from 'lucide-react'
import type { AccountPasskey } from '@awaitstep/ir'
import { useAddPasskey, useLeaveSecurityStep } from '../../data/dashboard/second-step'
import { AuthenticatorFields } from '../second-step/authenticator-fields'
import { RecoveryCodes } from '../second-step/recovery-codes'
import { RenamePasskeyDialog } from '../second-step/rename-passkey-dialog'
import { useAuthenticatorFlow } from '../second-step/use-authenticator-flow'
import { ActionCard } from '../ui/action-card'
import { AuthCard } from '../ui/auth-card'
import { Button } from '../ui/button'
import { Tile } from '../ui/tile'
import { OnboardingFrame } from './onboarding-frame'
import type { WelcomeNeeds } from './onboarding-steps'
import { failureText, failureLine } from '../../lib/action-toast'

type View = 'choose' | 'authenticator' | 'passkey'

/**
 * The Security step (40b–40e): add a passkey, an authenticator app, or
 * both — optional unless the instance requires one. Nothing is saved by looking; leaving it by any button marks
 * the first-run screens done.
 */
interface SecurityStepProps {
  next: string | undefined
  /** The instance requires a second step: there is no skipping. */
  required?: boolean
  /** What comes after the account's steps (the owner's instance setup). */
  needs?: WelcomeNeeds
  /** The step was left and the next screen isn't ready: its buttons stay loading. */
  leaving?: boolean
}

export function SecurityStep({
  next,
  required = false,
  needs = {},
  leaving = false,
}: SecurityStepProps) {
  const [view, setView] = useState<View>('choose')
  // Back slides the earlier screen in from the left; every other move, from the right.
  const [back, setBack] = useState(false)
  const [passkey, setPasskey] = useState<AccountPasskey | null>(null)
  const addPasskey = useAddPasskey()
  const authenticator = useAuthenticatorFlow()
  const leave = useLeaveSecurityStep(next, needs)
  const leavePending = leave.isPending || leaving
  const leaveError = leave.error ? (
    <p role="alert" className="text-2xs text-status-error">
      {failureLine(leave.error, 'Couldn’t continue. Try again.')}
    </p>
  ) : null

  function handleLeave() {
    leave.mutate()
  }

  // The browser's prompt closed without a passkey answers null: the two choices stay.
  function handlePasskey() {
    addPasskey.mutate(undefined, {
      onSuccess: (added) => {
        if (!added) return
        setPasskey(added)
        setBack(false)
        setView('passkey')
      },
    })
  }

  function handleAuthenticator() {
    authenticator.begin(() => {
      setBack(false)
      setView('authenticator')
    })
  }

  function handleBack() {
    setBack(true)
    setView(passkey ? 'passkey' : 'choose')
  }

  function handleRenamed(name: string) {
    setPasskey((current) => current && { ...current, name })
  }

  function handleCode(event: SubmitEvent) {
    event.preventDefault()
    authenticator.submit()
  }

  if (view === 'authenticator' && authenticator.setup && authenticator.on) {
    return (
      <OnboardingFrame current="security" width="md" screen="codes">
        <AuthCard
          width="md"
          title="Save your recovery codes"
          lead="Eight codes, each works once. Use one when you don’t have your app."
          actions={
            <Button
              type="button"
              onClick={handleLeave}
              loading={leavePending}
              disabled={!authenticator.saved}
            >
              Done
              <ArrowRight aria-hidden="true" />
            </Button>
          }
        >
          <RecoveryCodes
            codes={authenticator.setup.recoveryCodes}
            saved={authenticator.saved}
            onSavedChange={authenticator.setSaved}
          />
          {leaveError}
        </AuthCard>
      </OnboardingFrame>
    )
  }

  if (view === 'authenticator' && authenticator.setup) {
    return (
      <OnboardingFrame current="security" width="md" screen="authenticator">
        <AuthCard
          width="md"
          title="Scan this with your authenticator app"
          lead="Then enter the 6-digit code it shows."
        >
          <form onSubmit={handleCode} className="flex flex-col gap-5.5">
            <AuthenticatorFields
              totpURI={authenticator.setup.totpURI}
              code={authenticator.code}
              onCodeChange={authenticator.changeCode}
              error={authenticator.codeError}
            />
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="submit"
                loading={authenticator.submitting}
                disabled={!authenticator.canSubmit}
              >
                Turn on
              </Button>
              <Button type="button" variant="ghost" onClick={handleBack}>
                Back
              </Button>
            </div>
          </form>
        </AuthCard>
      </OnboardingFrame>
    )
  }

  if (view === 'passkey' && passkey) {
    return (
      <OnboardingFrame current="security" width="md" screen="passkey" back={back}>
        <AuthCard
          width="md"
          avatar={
            <Tile tone="ok" size="lg">
              <Check />
            </Tile>
          }
          title="Passkey added"
          lead="You can now sign in with it, no email link needed."
          actions={
            <>
              <Button type="button" onClick={handleLeave} loading={leavePending}>
                Continue
                <ArrowRight aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={handleAuthenticator}
                loading={authenticator.starting}
              >
                Add an authenticator app too
              </Button>
            </>
          }
        >
          <div className="flex items-center gap-3 rounded border border-border bg-card px-4 py-3">
            <Tile tone="ok" size="sm">
              <KeyRound />
            </Tile>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="truncate text-sm font-medium text-foreground">{passkey.name}</span>
              <span className="text-2xs text-muted-foreground">Added just now · this device</span>
            </span>
            <RenamePasskeyDialog passkey={passkey} onRenamed={handleRenamed} />
          </div>
          {leaveError}
        </AuthCard>
      </OnboardingFrame>
    )
  }

  const busy = addPasskey.isPending || authenticator.starting || leavePending
  const problem = failureText(addPasskey.error, 'Couldn’t add the passkey.')
  return (
    <OnboardingFrame current="security" width="sm" screen="choose" back={back}>
      <AuthCard
        width="sm"
        title="Protect your account"
        lead={
          required
            ? 'This instance requires a passkey or an authenticator app.'
            : 'Optional. You can add these later in Account.'
        }
      >
        <div className="flex flex-col gap-2.5">
          <ActionCard
            icon={KeyRound}
            tone="ok"
            title="Passkey"
            description="Sign in with this device or a security key."
            corner="Recommended"
            highlighted
            onSelect={handlePasskey}
            disabled={busy}
          />
          <ActionCard
            icon={Smartphone}
            tone="info"
            title="Authenticator app"
            description="Confirm sensitive changes with a 6-digit code."
            onSelect={handleAuthenticator}
            disabled={busy}
          />
        </div>
        {problem && (
          <p role="alert" className="text-2xs text-status-error">
            {problem}
          </p>
        )}
        {leaveError}
        {!required && (
          <div>
            <Button type="button" variant="ghost" onClick={handleLeave} loading={leavePending}>
              Skip for now
            </Button>
          </div>
        )}
      </AuthCard>
    </OnboardingFrame>
  )
}
