import type { ItemRemoval } from '@awaitstep/ir'
import { lockedVersionName } from './locked-version'

/** One locked live version refusing Delete: the account it runs on, and the version to unlock. */
export interface DeleteLock {
  accountId: string
  versionId: string
  reason: string
}

/**
 * Why Delete is refused: one line per account running a locked live version,
 * since deleting would take that version with it. Empty when nothing refuses
 * it, or before the counts arrive.
 */
/** Still deployed: its worker would go on running with nothing left here to take it down. */
export function deleteNeedsTakeDown(removal: ItemRemoval | undefined): boolean {
  return removal?.deployed === true
}

export function deleteLocks(removal: ItemRemoval | undefined): DeleteLock[] {
  return (removal?.lockedLive ?? []).map((l) => ({
    accountId: l.accountId,
    versionId: l.versionId,
    reason: `${lockedVersionName(l.version)} is locked on ${l.account}. Unlock it before deleting.`,
  }))
}
