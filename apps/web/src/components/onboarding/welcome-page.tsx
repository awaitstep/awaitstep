import { useIsMutating } from '@tanstack/react-query'
import { useMyInvites } from '../../data/dashboard/invites'
import { LEAVE_SECURITY_KEY } from '../../data/dashboard/second-step'
import { useAuthStore } from '../../stores/auth-store'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { GoTo } from './go-to'
import { InvitationsStep } from './invitations-step'
import { OnboardingFrame } from './onboarding-frame'
import { afterWelcome, welcomeScreen, type OnboardingStepId } from './onboarding-steps'
import { SecurityStep } from './security-step'
import { YouStep } from './you-step'

interface InvitationsScreenProps {
  email: string
  next: string | undefined
}

/** The invitations step with its list, read only once the person is on it. */
function InvitationsScreen({ email, next }: InvitationsScreenProps) {
  const invites = useMyInvites()

  // Nothing to show at all: /dashboard lists waiting invites too. A failed
  // refetch keeps the list (and the answers given) on the page.
  if (invites.isError && !invites.data) return <GoTo href={afterWelcome(next)} />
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
      <InvitationsStep invites={invites.data} email={email} next={next} />
    </OnboardingFrame>
  )
}

interface WelcomePageProps {
  step: OnboardingStepId
  next: string | undefined
}

/**
 * /welcome: what a new account sees once, before the dashboard. The name,
 * then Security (optional; leaving it marks the account through), then any
 * invitations, and on to where the person was heading. An account already
 * through has nothing here but the invitations step.
 */
export function WelcomePage({ step, next }: WelcomePageProps) {
  const user = useAuthStore((s) => s.user)
  const leavingSecurity = useIsMutating({ mutationKey: LEAVE_SECURITY_KEY }) > 0

  if (!user) return null
  // Leaving Security: it stays up, its button loading, until the next page is
  // ready, whatever the URL and the account say in between.
  if (leavingSecurity) return <SecurityStep next={next} />
  const screen = welcomeScreen(user, step)
  if (screen === 'leave') return <GoTo href={afterWelcome(next)} />
  if (screen === 'invitations') return <InvitationsScreen email={user.email} next={next} />
  if (screen === 'security') return <SecurityStep next={next} />
  return (
    <OnboardingFrame current="you" width="sm">
      <YouStep user={user} next={next} />
    </OnboardingFrame>
  )
}
