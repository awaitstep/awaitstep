import { failureLine, failureText } from '../../lib/action-toast'
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import {
  useAcceptPendingInvite,
  useDeclineInvite,
  useUndoDeclineInvite,
} from '../../data/dashboard/invites'
import type { PendingInvite } from '../../types/dashboard/invites'
import { withKeptInvites } from '../invites/kept-invites'
import { AuthCard } from '../ui/auth-card'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { ListCard, ListRow } from '../ui/list-card'
import { Tile } from '../ui/tile'
import {
  allJoined,
  invitationsLead,
  invitationsTitle,
  inviteLine,
  joinedInvites,
  markAnswered,
  settleAccept,
  type AnsweredInvite,
  type JoinedInvite,
} from './invitation-answers'
import { SignedInAs } from './signed-in-as'

interface InvitationRowProps {
  invite: PendingInvite
  answered: AnsweredInvite | undefined
  /** The API still lists it: a refused one that it dropped can't be answered again. */
  stillOpen: boolean
  /** This row's Accept is running. */
  accepting: boolean
  /** An Accept is running somewhere on the page: every answer waits for it. */
  locked: boolean
  onAccept: (invite: PendingInvite) => void
  onDeclined: (invite: PendingInvite) => void
  onUndone: (token: string) => void
}

function InvitationRow({
  invite,
  answered,
  stillOpen,
  accepting,
  locked,
  onAccept,
  onDeclined,
  onUndone,
}: InvitationRowProps) {
  const decline = useDeclineInvite(invite.token)
  const undo = useUndoDeclineInvite(invite.token)
  const busy = locked || decline.isPending || undo.isPending
  const answer = answered?.answer
  const error =
    answered?.error ??
    failureText(decline.error, 'Couldn’t decline the invite.') ??
    failureText(undo.error, 'Couldn’t undo the decline.')
  const canAnswer = accepting || answer === undefined || (answer === 'refused' && stillOpen)
  const line = answer === 'declined' ? 'Declined.' : inviteLine(invite)

  function handleAccept() {
    onAccept(invite)
  }

  // Marked first: the decline's refetch drops the invite from the list, and
  // the row must still be here to say so and offer Undo.
  function handleDecline() {
    onDeclined(invite)
    decline.mutate(undefined, { onError: () => onUndone(invite.token) })
  }

  function handleUndo() {
    undo.mutate(undefined, { onSuccess: () => onUndone(invite.token) })
  }

  return (
    <ListRow
      leading={
        <Tile tone="info" size="md">
          {invite.org.initial}
        </Tile>
      }
      title={invite.org.name}
      badge={answer === 'accepted' && !accepting && <Badge variant="success">Joined</Badge>}
      description={
        <>
          {line}
          {error && (
            <span role="alert" className="block text-status-error">
              {error}
            </span>
          )}
        </>
      }
      trailing={
        <>
          {answer === 'declined' && (
            <Button variant="outline" size="sm" onClick={handleUndo} disabled={busy}>
              Undo
            </Button>
          )}
          {canAnswer && (
            <>
              <Button variant="outline" size="sm" onClick={handleDecline} disabled={busy}>
                Decline
              </Button>
              <Button size="sm" onClick={handleAccept} loading={accepting} disabled={busy}>
                Accept
              </Button>
            </>
          )}
        </>
      }
    />
  )
}

interface InvitationsStepProps {
  /** The invites still open, as the API lists them. */
  invites: PendingInvite[]
  email: string
  /** The person may start their own organization instead. */
  canCreate: boolean
  /** The step was left and the next page isn't ready: its button stays loading. */
  leaving: boolean
  leaveError: Error | null
  /** Left, with what was joined here. */
  onDone: (joined: JoinedInvite[]) => void
}

/**
 * "Teams are waiting for you" (41a): accept or decline each invite sent to
 * this address, or start an organization instead. An answered invite stays
 * on the page; the list itself no longer has it, so the page keeps it here.
 */
export function InvitationsStep({
  invites,
  email,
  canCreate,
  leaving,
  leaveError,
  onDone,
}: InvitationsStepProps) {
  const accept = useAcceptPendingInvite()
  const [answered, setAnswered] = useState<AnsweredInvite[]>([])
  const rows = withKeptInvites(invites, answered)
  const answerFor = (token: string) => answered.find((a) => a.invite.token === token)
  // One Accept at a time: a second `mutate` would drop the first one's answer.
  const locked = accept.isPending || leaving

  function unmark(token: string) {
    setAnswered((current) => current.filter((a) => a.invite.token !== token))
  }

  // Marked first, as a decline is: the refetch drops an accepted invite from the list.
  function handleAccept(invite: PendingInvite) {
    if (locked) return
    const marked = markAnswered(answered, rows, [invite], 'accepted')
    setAnswered(marked)
    accept.mutate(invite.token, {
      onSuccess: (outcome) => {
        setAnswered((current) => settleAccept(current, outcome))
        const after = settleAccept(marked, outcome)
        if (allJoined(rows, after)) onDone(joinedInvites(after))
      },
      // The answer never arrived: the row is open again, saying so.
      onError: () => setAnswered((current) => settleAccept(current, { token: invite.token })),
    })
  }

  function handleDeclined(invite: PendingInvite) {
    setAnswered((current) => markAnswered(current, rows, [invite], 'declined'))
  }

  function handleContinue() {
    onDone(joinedInvites(answered))
  }

  const joinedAny = joinedInvites(answered).length > 0
  const allDeclined = rows.every((row) => answerFor(row.token)?.answer === 'declined')
  const instead = canCreate ? 'Create your own organization' : 'Skip for now'

  return (
    <AuthCard
      width="md"
      title={invitationsTitle(rows.length)}
      lead={invitationsLead(rows.length, email)}
    >
      <ListCard label="Invites">
        {rows.map((invite) => (
          <InvitationRow
            key={invite.token}
            invite={invite}
            answered={answerFor(invite.token)}
            stillOpen={invites.some((row) => row.token === invite.token)}
            accepting={accept.isPending && accept.variables === invite.token}
            locked={locked}
            onAccept={handleAccept}
            onDeclined={handleDeclined}
            onUndone={unmark}
          />
        ))}
      </ListCard>
      {leaveError && (
        <p role="alert" className="text-2xs text-status-error">
          {failureLine(leaveError, 'Couldn’t continue. Try again.')}
        </p>
      )}
      <Button
        className="w-full"
        variant={joinedAny ? 'default' : 'outline'}
        onClick={handleContinue}
        loading={leaving}
        disabled={locked}
      >
        {joinedAny || allDeclined ? 'Continue' : instead}
        <ArrowRight aria-hidden="true" />
      </Button>
      <SignedInAs email={email} />
    </AuthCard>
  )
}
