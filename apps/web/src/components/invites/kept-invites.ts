import type { PendingInvite } from '../../types/dashboard/invites'

/** An invite answered on the page: the list drops it, so the page keeps it to show the answer. */
export interface KeptInvite {
  invite: PendingInvite
  /** Where it stood when answered, so it doesn't jump once the list drops it. */
  index: number
}

/** The open invites, with those the page kept put back where they stood. */
export function withKeptInvites(open: PendingInvite[], kept: KeptInvite[]): PendingInvite[] {
  const rows = [...open]
  for (const { invite, index } of [...kept].sort((a, b) => a.index - b.index)) {
    if (!rows.some((row) => row.token === invite.token)) {
      rows.splice(Math.min(index, rows.length), 0, invite)
    }
  }
  return rows
}
