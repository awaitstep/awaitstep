import { failureText } from '../../lib/action-toast'
import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import {
  useAcceptInvites,
  useDeclineInvite,
  useUndoDeclineInvite,
} from '../../data/dashboard/invites'
import type { PendingInvite } from '../../types/dashboard/invites'
import { withKeptInvites } from '../invites/kept-invites'
import { useGoTo } from '../navigation/router-shell-link'
import { AuthCard } from '../ui/auth-card'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { ListCard, ListRow } from '../ui/list-card'
import { Separator } from '../ui/separator'
import { ShellLink } from '../ui/shell-link'
import { Tile } from '../ui/tile'
import { GoTo } from './go-to'
import { useMayCreateOrg } from '../../extensions/sessions'
import {
  allJoined,
  invitationsLead,
  invitationsTitle,
  inviteLine,
  leavePath,
  markAnswered,
  settleAccepts,
  type AnsweredInvite,
} from './invitation-answers'
import { afterAccountSteps, type WelcomeNeeds } from './onboarding-steps'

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
  const line =
    answer === 'declined' ? `Declined. ${invite.invitedBy} was told.` : inviteLine(invite)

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
  /** Where the person was heading before the screens took over. */
  next: string | undefined
  /** What comes after the account's steps (the owner's instance setup). */
  needs?: WelcomeNeeds
}

/**
 * "Teams are waiting for you" (41a): accept or decline each invite sent to
 * this address, or start an organization instead. An answered invite stays
 * on the page; the list itself no longer has it, so the page keeps it here.
 */
export function InvitationsStep({ invites, email, next, needs = {} }: InvitationsStepProps) {
  const accept = useAcceptInvites()
  const goTo = useGoTo()
  const canCreate = useMayCreateOrg()
  const [answered, setAnswered] = useState<AnsweredInvite[]>([])
  const rows = withKeptInvites(invites, answered)
  // The owner's instance setup comes first, then the place joined or headed for.
  const leaveTo = (list: AnsweredInvite[]) => afterAccountSteps(leavePath(list, next), needs)
  const answerFor = (token: string) => answered.find((a) => a.invite.token === token)
  const open = rows.filter((row) => answerFor(row.token) === undefined)
  // One Accept at a time: a second `mutate` would drop the first one's answer.
  const locked = accept.isPending

  function unmark(token: string) {
    setAnswered((current) => current.filter((a) => a.invite.token !== token))
  }

  // Marked first, as a decline is: the refetch drops an accepted invite from the list.
  function acceptThese(list: PendingInvite[]) {
    if (locked || list.length === 0) return
    const marked = markAnswered(answered, rows, list, 'accepted')
    setAnswered((current) => markAnswered(current, rows, list, 'accepted'))
    accept.mutate(
      list.map((invite) => invite.token),
      {
        onSuccess: (outcomes) => {
          setAnswered((current) => settleAccepts(current, outcomes))
          const after = settleAccepts(marked, outcomes)
          if (allJoined(rows, after)) goTo(leaveTo(after), { replace: true })
        },
        // The answers never arrived: each row is open again, saying so.
        onError: () =>
          setAnswered((current) =>
            settleAccepts(
              current,
              list.map((invite) => ({ token: invite.token })),
            ),
          ),
      },
    )
  }

  function handleAccept(invite: PendingInvite) {
    acceptThese([invite])
  }

  function handleAcceptAll() {
    acceptThese(open)
  }

  function handleDeclined(invite: PendingInvite) {
    setAnswered((current) => markAnswered(current, rows, [invite], 'declined'))
  }

  function handleContinue() {
    goTo(leaveTo(answered), { replace: true })
  }

  // Nothing is waiting and nothing was answered here: the step has nothing to show.
  if (rows.length === 0) return <GoTo href={leaveTo(answered)} />

  const hasAnswered = answered.some((a) => a.answer !== 'refused')

  return (
    <AuthCard
      width="md"
      title={invitationsTitle(rows.length)}
      lead={invitationsLead(rows.length, email)}
    >
      <ListCard label="Invitations">
        {rows.map((invite) => (
          <InvitationRow
            key={invite.token}
            invite={invite}
            answered={answerFor(invite.token)}
            stillOpen={invites.some((row) => row.token === invite.token)}
            accepting={locked && (accept.variables?.includes(invite.token) ?? false)}
            locked={locked}
            onAccept={handleAccept}
            onDeclined={handleDeclined}
            onUndone={unmark}
          />
        ))}
      </ListCard>
      {open.length > 1 && (
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="min-w-40 flex-1 text-xs text-muted-foreground">
            Accept them all and switch between them any time.
          </span>
          <Button variant="outline" size="sm" onClick={handleAcceptAll} disabled={locked}>
            Accept all
          </Button>
        </div>
      )}
      <Button
        className="w-full"
        variant={hasAnswered ? 'default' : 'outline'}
        onClick={handleContinue}
        disabled={locked}
      >
        {hasAnswered ? 'Continue' : 'Skip for now'}
        <ArrowRight aria-hidden="true" />
      </Button>
      {canCreate && (
        <>
          <Separator />
          {/* A one-off row: a question beside its one action, outside any list. */}
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex min-w-40 flex-1 flex-col gap-0.5">
              <span className="text-sm font-medium text-foreground">Here for something else?</span>
              <span className="text-xs text-muted-foreground">
                Start your own organization instead.
              </span>
            </span>
            <Button asChild variant="outline" size="sm">
              <ShellLink href="/dashboard?new=org">Create one</ShellLink>
            </Button>
          </div>
        </>
      )}
    </AuthCard>
  )
}
