import type { ItemRemoval } from '@awaitstep/ir'

/**
 * Why Delete is disabled: an account runs a locked live version, and deleting
 * would take that version with it.
 */
export function deleteBlockedReason(removal: ItemRemoval | undefined): string | null {
  return removal && removal.lockedLive > 0
    ? 'A live version is locked. Unlock it before deleting.'
    : null
}
