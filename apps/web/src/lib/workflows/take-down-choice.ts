import type { ItemLiveAccount } from '@awaitstep/ir'

export interface TakeDownChoice {
  /** The account it stops on; undefined once that one is no longer live. */
  target: ItemLiveAccount | undefined
  /** More than one to pick from, or the picked one is gone. */
  choosing: boolean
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
  return { target, choosing: live.length > 1 || (lost && live.length > 0) }
}
