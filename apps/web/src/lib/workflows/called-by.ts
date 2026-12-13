import type { ItemCallers } from '@awaitstep/ir'

/** "Order Flow", "Order Flow and Billing", "Order Flow and 2 more". */
function whoCalls(callers: ItemCallers): string {
  const [first, second] = callers.first
  if (callers.count === 1 && first) return first
  if (callers.count === 2 && first && second) return `${first} and ${second}`
  if (first) return `${first} and ${callers.count - 1} more`
  return callers.count === 1
    ? 'one workflow or function'
    : `${callers.count} workflows or functions`
}

/** "Called by Order Flow and 2 more. They’ll fail their next deploy", without the ending. */
function callerSentence(callers: ItemCallers): string {
  const one = callers.count === 1
  return `Called by ${whoCalls(callers)}. ${one ? 'It’ll' : 'They’ll'} fail ${one ? 'its' : 'their'} next deploy`
}

/**
 * What Delete warns with: who calls it, and that their next deploy fails.
 * Null when nothing calls it, or before the counts arrive. A caller already
 * deployed keeps its binding until it is deployed again, so nothing breaks
 * this minute — the next deploy does.
 */
export function calledByWarning(callers: ItemCallers | undefined): string | null {
  if (!callers || callers.count === 0) return null
  return `${callerSentence(callers)}.`
}

/**
 * Whether unsharing it must be asked about first: something in another
 * workspace calls it. A read that failed answers null: the caller asks
 * anyway, saying it couldn't check.
 */
export function unshareNeedsAsking(callers: ItemCallers | null): boolean {
  return callers !== null && callers.count > 0
}

/**
 * What Unshare asks with: callers in other workspaces keep what is deployed,
 * and fail their next deploy until it is shared again. Null when none do.
 */
export function unshareWarning(callers: ItemCallers | undefined): string | null {
  if (!callers || callers.count === 0) return null
  return `${callerSentence(callers)} until it’s shared again.`
}
