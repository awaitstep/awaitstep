import { useEffect } from 'react'
import {
  useAcceptInvite,
  useAskForNewInvite,
  useDeclineInvite,
  useInvite,
  useUndoDeclineInvite,
} from '../../data/dashboard/invites'
import { ApiError } from '../../lib/api-client'
import { handleSignOut } from '../../lib/auth-client'
import { signInPath } from '../../lib/auth-redirect'
import { invitePath } from '../../lib/dashboard-paths'
import { failureText } from '../../lib/action-toast'
import { landingPath } from './invite-format'
import { LoadError } from '../ui/load-error'
import { Bone, LoadingRegion } from '../ui/skeletons'
import { AuthLayout } from '../shell/auth-layout'
import { useGoTo } from '../navigation/router-shell-link'
import {
  DeclinedInvite,
  ExpiredInvite,
  GoneInvite,
  OpenInvite,
  WrongAccountInvite,
} from './invite-states'

const FOOTER_LINKS = [{ label: 'Docs', href: 'https://docs.awaitstep.dev' }]

interface InvitePageProps {
  token: string
}

/** `/invite/<token>`: AcceptInvite, InviteWrongAccount or InviteExpired, from the data (D-P9-3). */
export function InvitePage({ token }: InvitePageProps) {
  const invite = useInvite(token)
  const accept = useAcceptInvite(token)
  const decline = useDeclineInvite(token)
  const undo = useUndoDeclineInvite(token)
  const ask = useAskForNewInvite(token)
  const goTo = useGoTo()

  // Nobody is signed in: the invite page is public, the invite is not. Sign
  // in (which creates the account) and come straight back here. A
  // navigation after the answer arrives is a side effect, hence the effect.
  const signedOut = invite.error instanceof ApiError && invite.error.status === 401
  useEffect(() => {
    if (signedOut) window.location.assign(signInPath(invitePath(token)))
  }, [signedOut, token])

  function handleAccept() {
    decline.reset()
    accept.mutate(undefined, { onSuccess: (landing) => goTo(landingPath(landing)) })
  }

  function handleDecline() {
    accept.reset()
    decline.mutate()
  }

  function handleUndo() {
    undo.reset()
    undo.mutate()
  }

  function handleAsk() {
    ask.mutate()
  }

  function handleSwitchAccount() {
    void handleSignOut(invitePath(token))
  }

  function handleRetry() {
    void invite.refetch()
  }

  const busy = accept.isPending || decline.isPending || undo.isPending
  const answerError =
    failureText(accept.error, 'Couldn’t accept the invite.') ??
    failureText(decline.error, 'Couldn’t decline the invite.')

  let card
  if (signedOut) {
    card = (
      <LoadingRegion label="Taking you to sign in">
        <Bone className="h-12 w-64" />
        <Bone className="h-48 w-full rounded" />
      </LoadingRegion>
    )
  } else if (invite.isError) {
    card = (
      <LoadError
        title="Couldn’t open this invite"
        detail="Nothing was changed. Try again in a moment."
        onRetry={handleRetry}
        retrying={invite.isFetching}
      />
    )
  } else if (!invite.data) {
    card = (
      <LoadingRegion label="Opening the invite">
        <Bone className="h-12 w-64" />
        <Bone className="h-48 w-full rounded" />
      </LoadingRegion>
    )
  } else {
    const view = invite.data
    switch (view.state) {
      case 'open':
        card = (
          <OpenInvite
            invite={view.invite}
            viewerEmail={view.viewerEmail}
            busy={busy}
            error={answerError}
            onAccept={handleAccept}
            onDecline={handleDecline}
            onSwitchAccount={handleSwitchAccount}
          />
        )
        break
      case 'declined':
        card = (
          <DeclinedInvite
            invite={view.invite}
            busy={busy}
            error={failureText(undo.error, 'Couldn’t undo the decline.')}
            onUndo={handleUndo}
          />
        )
        break
      case 'wrong-account':
        card = (
          <WrongAccountInvite
            invite={view.invite}
            viewerEmail={view.viewerEmail}
            onSwitchAccount={handleSwitchAccount}
          />
        )
        break
      case 'expired':
        card = (
          <ExpiredInvite
            invite={view.invite}
            asked={view.askedForNew}
            busy={ask.isPending}
            error={failureText(ask.error, 'Couldn’t ask for a new invite.')}
            onAsk={handleAsk}
          />
        )
        break
      case 'gone':
        card = <GoneInvite />
    }
  }

  return <AuthLayout footerLinks={FOOTER_LINKS}>{card}</AuthLayout>
}
