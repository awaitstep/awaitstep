import { useIsMutating, useMutationState } from '@tanstack/react-query'
import { useMyInvites } from '../../data/dashboard/invites'
import { LEAVE_SECURITY_KEY } from '../../data/dashboard/second-step'
import { useAuthStore } from '../../stores/auth-store'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { GoTo } from './go-to'
import { InvitationsStep } from './invitations-step'
import { OnboardingFrame } from './onboarding-frame'
import { useState } from 'react'
import {
  afterAccountSteps,
  afterWelcome,
  welcomeScreen,
  type WelcomeNeeds,
  type WelcomeStepId,
} from './onboarding-steps'
import { useEnabledExtensions } from '../../extensions/registry'
import { setupNeededBy } from '../../extensions/sessions'
import { useInstanceStore } from '../../stores/instance-store'
import { SecurityStep } from './security-step'
import { YouStep } from './you-step'

interface InvitationsScreenProps {
  email: string
  next: string | undefined
  needs: WelcomeNeeds
}

/** The invitations step with its list, read only once the person is on it. */
function InvitationsScreen({ email, next, needs }: InvitationsScreenProps) {
  const invites = useMyInvites()

  // Nothing to show at all: /dashboard lists waiting invites too. A failed
  // refetch keeps the list (and the answers given) on the page.
  if (invites.isError && !invites.data) return <GoTo href={afterAccountSteps(next, needs)} />
  if (!invites.data) {
    return (
      <OnboardingFrame current="invitations" width="md">
        <LoadingRegion label="Looking for invitations">
          <Bone className="h-12 w-64" />
          <Bone className="h-36 w-full rounded" />
        </LoadingRegion>
      </OnboardingFrame>
    )
  }
  return (
    <OnboardingFrame current="invitations" width="md">
      <InvitationsStep invites={invites.data} email={email} next={next} needs={needs} />
    </OnboardingFrame>
  )
}

interface WelcomePageProps {
  step: WelcomeStepId
  next: string | undefined
  /** What the install still asks of this person (a second step, its first-run setup). */
  needs: WelcomeNeeds
}

/**
 * /welcome: what a new account sees once, before the dashboard. The name,
 * then Security (optional; leaving it marks the account through), then any
 * invitations, and on to where the person was heading. An account already
 * through has nothing here but the invitations step, a second step the
 * install requires, and the install's own first-run setup if they own it.
 */
export function WelcomePage({ step, next, needs }: WelcomePageProps) {
  const user = useAuthStore((s) => s.user)
  const sessions = useInstanceStore((s) => s.sessions)
  const Setup = setupNeededBy(useEnabledExtensions(), sessions)?.slots?.['welcome.setup']
  // Asked for a second step on arriving: Security stays through its screens
  // (the recovery codes) even once the account has one.
  const [askedSecondStep] = useState(needs.secondStep === true)
  const secondStep = needs.secondStep === true || (askedSecondStep && step === 'security')
  // After the account's own steps, an extension's first-run screen; then onward.
  // A step that leaves by itself is caught by the signed-in layout's gate.
  const onward = afterAccountSteps(next, needs)
  const leavingSecurity = useIsMutating({ mutationKey: LEAVE_SECURITY_KEY }) > 0
  const lastLeave = useMutationState({
    filters: { mutationKey: LEAVE_SECURITY_KEY },
    select: (mutation) => mutation.state.status,
  }).at(-1)
  const screen = user ? welcomeScreen(user, step, { ...needs, secondStep }) : null
  // Leaving Security: it stays up, its button loading, until the next screen
  // can show. The leave ends before the page has the account's new state, and
  // in between the old one would show the name screen again.
  const [leaving, setLeaving] = useState(false)
  const arrived = screen !== 'you' && screen !== 'security'
  if (leavingSecurity && !leaving) setLeaving(true)
  if (leaving && !leavingSecurity && (arrived || lastLeave === 'error')) setLeaving(false)

  if (!user) return null
  if (leavingSecurity || leaving) {
    return <SecurityStep next={next} required={secondStep} needs={needs} leaving />
  }
  if (screen === 'setup' && Setup) return <Setup next={next} />
  if (screen === 'leave' || screen === 'setup') {
    return <GoTo href={step === 'setup' ? afterWelcome(next) : onward} />
  }
  if (screen === 'invitations') {
    return <InvitationsScreen email={user.email} next={next} needs={needs} />
  }
  if (screen === 'security') {
    return <SecurityStep next={next} required={secondStep} needs={needs} />
  }
  return (
    <OnboardingFrame current="you" width="sm">
      <YouStep user={user} next={next} />
    </OnboardingFrame>
  )
}
