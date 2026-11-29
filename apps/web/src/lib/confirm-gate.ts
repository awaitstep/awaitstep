import { CONFIRM_REQUIRED, type ConfirmWays } from '@awaitstep/ir'
import { useConfirmStore } from '../stores/confirm-store'

/**
 * What a refusal says the person can confirm with, or null when it is any
 * other refusal. The API and better-auth both answer a sensitive change from
 * an unconfirmed session with `code: CONFIRM_REQUIRED` and `ways`.
 */
export function confirmRefusal(body: unknown): ConfirmWays | null {
  const refusal = body as { code?: unknown; ways?: Partial<ConfirmWays> | null } | null
  if (refusal?.code !== CONFIRM_REQUIRED) return null
  const ways = {
    authenticator: refusal.ways?.authenticator === true,
    passkey: refusal.ways?.passkey === true,
  }
  // Nothing to confirm with is nothing the dialog can ask for.
  return ways.authenticator || ways.passkey ? ways : null
}

/** Opens "Confirm it's you" and waits for the answer. Never asks outside a browser. */
export function askToConfirm(ways: ConfirmWays): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false)
  return useConfirmStore.getState().ask(ways)
}

/**
 * A better-auth client call, asked again once after the person confirms.
 * Declined, the first refusal is the answer.
 */
export async function withConfirm<T extends { error: unknown }>(
  call: () => Promise<T>,
): Promise<T> {
  const first = await call()
  const ways = confirmRefusal(first.error)
  if (!ways || !(await askToConfirm(ways))) return first
  return call()
}
