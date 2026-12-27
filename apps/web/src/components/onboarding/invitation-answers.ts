import type { AcceptOutcome } from '../../data/dashboard/invites'
import type { AcceptedInvite, PendingInvite } from '../../types/dashboard/invites'
import { invitePath } from '../../lib/dashboard-paths'
import { inviteRole, landingPath } from '../invites/invite-format'
import type { KeptInvite } from '../invites/kept-invites'
import { afterWelcome, safeNext } from './onboarding-steps'

// What the invitations step (41a) says and where it leads, from the invites
// and the answers given on this page.

/** An invite answered here; `refused` is an Accept the API turned down. */
export interface AnsweredInvite extends KeptInvite {
  answer: 'accepted' | 'declined' | 'refused'
  /** Where an accepted one opens; missing while the Accept is still running. */
  landing?: AcceptedInvite
  /** Why a refused one was refused. */
  error?: string
}

/** Marks invites answered, each where it stands in `rows`, replacing an earlier answer. */
export function markAnswered(
  current: AnsweredInvite[],
  rows: PendingInvite[],
  invites: PendingInvite[],
  answer: AnsweredInvite['answer'],
): AnsweredInvite[] {
  const tokens = new Set(invites.map((invite) => invite.token))
  return [
    ...current.filter((a) => !tokens.has(a.invite.token)),
    ...invites.map((invite) => ({
      invite,
      index: rows.findIndex((row) => row.token === invite.token),
      answer,
    })),
  ]
}

/** What the API said to an Accept: joined with where it opens, or refused with why. */
export function settleAccept(current: AnsweredInvite[], outcome: AcceptOutcome): AnsweredInvite[] {
  return current.map((entry): AnsweredInvite => {
    if (entry.invite.token !== outcome.token) return entry
    const { invite, index } = entry
    return outcome.landing
      ? { invite, index, answer: 'accepted', landing: outcome.landing }
      : { invite, index, answer: 'refused', error: outcome.error ?? 'Couldn’t accept the invite' }
  })
}

/** Whether every invite on the page is joined: nothing left to answer or undo. */
export function allJoined(rows: PendingInvite[], answered: AnsweredInvite[]): boolean {
  return (
    rows.length > 0 &&
    rows.every((row) =>
      answered.some((a) => a.invite.token === row.token && a.answer === 'accepted' && a.landing),
    )
  )
}

/** "Ben Carter, as Editor in Sales": who invited you, as what, and where. */
export function inviteLine(invite: PendingInvite): string {
  const role = inviteRole(invite).label
  return invite.place
    ? `${invite.invitedBy}, as ${role} in ${invite.place.name}`
    : `${invite.invitedBy}, as ${role}`
}

export function invitationsTitle(count: number): string {
  return count === 1 ? 'A team is waiting for you' : `${count} teams are waiting for you`
}

export function invitationsLead(count: number, email: string): string {
  return count === 1 ? `The invite was sent to ${email}.` : `The invites were sent to ${email}.`
}

/** An organization joined here, and where it opens. */
export interface JoinedInvite {
  token: string
  organization: string
  landing: AcceptedInvite
}

export function joinedInvites(answered: AnsweredInvite[]): JoinedInvite[] {
  return answered.flatMap((a) =>
    a.answer === 'accepted' && a.landing
      ? [{ token: a.invite.token, organization: a.invite.org.name, landing: a.landing }]
      : [],
  )
}

/**
 * Where the first run ends: where the person was heading, unless that was an
 * invite they have accepted here; else the one place joined, else /dashboard
 * (which lists everything joined).
 */
export function leavePath(joined: JoinedInvite[], next: string | undefined): string {
  const asked = safeNext(next)
  const accepted = joined.some((j) => asked?.split(/[?#]/)[0] === invitePath(j.token))
  if (asked && !accepted) return asked
  return joined.length === 1 ? landingPath(joined[0]!.landing) : afterWelcome(undefined)
}
