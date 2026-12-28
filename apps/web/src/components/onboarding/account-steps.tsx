import { useEffect, useRef, useState } from 'react'
import { useMyInvites } from '../../data/dashboard/invites'
import { useFinishFirstRun } from '../../data/dashboard/onboarding'
import { useMayCreateOrg } from '../../extensions/sessions'
import { failureLine } from '../../lib/action-toast'
import type { PendingInvite } from '../../types/dashboard/invites'
import { landingPath } from '../invites/invite-format'
import { LoadError } from '../ui/load-error'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { leavePath, type JoinedInvite } from './invitation-answers'
import { InvitationsStep } from './invitations-step'
import { NameStep } from './name-step'
import { NamesStep } from './names-step'
import { OnboardingFrame } from './onboarding-frame'
import type { WelcomeNeeds } from './onboarding-steps'

interface AccountStepsProps {
  user: { name?: string | null; email: string }
  /** The person is in an organization already. */
  inOrganization: boolean
  next: string | undefined
  needs: WelcomeNeeds
}

function LoadingStep() {
  return (
    <OnboardingFrame width="sm" screen="loading">
      <LoadingRegion label="Getting things ready">
        <Bone className="h-8 w-64" />
        <Bone className="h-28 w-full rounded" />
      </LoadingRegion>
    </OnboardingFrame>
  )
}

/** Nothing left to ask: marks the screens done and goes on. */
function FinishStep({ onFinish, error }: { onFinish: () => void; error: Error | null }) {
  const started = useRef(false)

  // The screen has no button to press: showing it is what finishes. Asked once; a repeat changes nothing.
  useEffect(() => {
    if (started.current) return
    started.current = true
    onFinish()
  })

  if (!error) return <LoadingStep />
  return (
    <OnboardingFrame width="md" screen="failed">
      <LoadError
        title="Couldn’t continue"
        detail={failureLine(error, 'Try again in a moment.')}
        onRetry={onFinish}
      />
    </OnboardingFrame>
  )
}

/** The screens with the invites read: those first, then the names still missing. */
function AccountFlow({
  user,
  inOrganization,
  next,
  needs,
  invites,
}: AccountStepsProps & { invites: PendingInvite[] }) {
  const finish = useFinishFirstRun(needs)
  const canCreate = useMayCreateOrg() && !inOrganization
  const [answering, setAnswering] = useState(invites.length > 0)
  const [joined, setJoined] = useState<JoinedInvite[]>([])
  const named = (user.name?.trim() ?? '') !== ''
  const busy = finish.isPending || finish.isSuccess
  const only = joined.length === 1 ? joined[0] : undefined

  function handleAnswered(accepted: JoinedInvite[]) {
    const startsTheirOwn = canCreate && accepted.length === 0
    if (named && !startsTheirOwn) {
      finish.mutate({ path: leavePath(accepted, next) })
      return
    }
    setJoined(accepted)
    setAnswering(false)
  }

  function handleFinish(name?: string) {
    finish.mutate({ name, path: leavePath(joined, next) })
  }

  function handleEdit() {
    if (finish.isError) finish.reset()
  }

  if (answering) {
    return (
      <OnboardingFrame width="md" screen="invites">
        <InvitationsStep
          invites={invites}
          email={user.email}
          canCreate={canCreate}
          leaving={busy}
          leaveError={finish.error}
          onDone={handleAnswered}
        />
      </OnboardingFrame>
    )
  }
  if (canCreate && joined.length === 0) {
    return (
      <OnboardingFrame width="sm" screen="names">
        <NamesStep user={user} next={next} needs={needs} />
      </OnboardingFrame>
    )
  }
  if (named) return <FinishStep onFinish={() => handleFinish()} error={finish.error} />
  return (
    <OnboardingFrame width="sm" screen="name">
      <NameStep
        email={user.email}
        joined={only?.organization}
        opensJoined={only !== undefined && leavePath(joined, next) === landingPath(only.landing)}
        busy={busy}
        error={finish.error}
        onSubmit={handleFinish}
        onEdit={handleEdit}
      />
    </OnboardingFrame>
  )
}

/**
 * A new account's own screens: the invites waiting, if any, then what to call
 * them. Someone nobody invited names their organization too, and starts in a
 * project of it; everyone else goes where they joined, or were heading.
 */
export function AccountSteps(props: AccountStepsProps) {
  const invites = useMyInvites()

  function handleRetry() {
    void invites.refetch()
  }

  // Not taken for "no invites": someone invited must not be given an organization of their own.
  if (invites.isError && !invites.data) {
    return (
      <OnboardingFrame width="md" screen="failed">
        <LoadError
          title="Couldn’t load your invites"
          detail={failureLine(invites.error, 'Try again in a moment.')}
          onRetry={handleRetry}
          retrying={invites.isFetching}
        />
      </OnboardingFrame>
    )
  }
  if (!invites.data) return <LoadingStep />
  return <AccountFlow {...props} invites={invites.data} />
}
