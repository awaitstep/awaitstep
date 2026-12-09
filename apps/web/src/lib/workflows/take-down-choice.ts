import type { ItemLiveAccount } from '@awaitstep/ir'
import { lockedVersionName } from './locked-version'

export interface TakeDownChoice {
  /** The account it stops on; undefined once that one is no longer live. */
  target: ItemLiveAccount | undefined
  /** More than one to pick from, or the picked one is gone. */
  choosing: boolean
  /** Why Take down is disabled: the chosen account's live version is locked. */
  lockedReason: string | null
}

/**
 * What Take down stops. Only the account chosen when the dialog opened, or
 * picked since: never another because the list changed underneath.
 */
export function takeDownChoice(
  live: readonly ItemLiveAccount[],
  choice: string | null,
): TakeDownChoice {
  const target = live.find((l) => l.accountId === choice)
  const lost = choice !== null && !target
  const lockedReason = target?.locked
    ? `${lockedVersionName(target.version)} is locked on ${target.account}. Unlock it before taking it down.`
    : null
  return { target, choosing: live.length > 1 || (lost && live.length > 0), lockedReason }
}
