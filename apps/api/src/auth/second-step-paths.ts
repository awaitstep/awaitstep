import { stripUnsafeText } from '@awaitstep/ir'

// The authenticator app and passkeys: which of better-auth's paths are closed,
// ask to confirm first, prove a second step, and what their answers leave out.

type SecondStepEvent =
  'account.authenticator_off' | 'account.passkey_add' | 'account.passkey_remove'

/**
 * Checking a code is `POST /api/account/confirm`'s, which counts wrong ones
 * and locks; better-auth's own endpoints count nothing for a signed-in
 * session. They stay callable from the server, where that route calls them.
 */
export const SERVER_ONLY_PATHS = new Set([
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
])

/** Where the person goes instead of the two code paths. */
export const USE_CONFIRM = 'Codes are checked through POST /api/account/confirm'

/**
 * better-auth's own sensitive paths: someone with an authenticator app or a
 * passkey confirms with it first (see `requireConfirmed` for this API's own
 * routes). Adding a second way to confirm is on the list, or a stolen
 * session could add its own and confirm with that.
 */
export const CONFIRM_FIRST_PATHS = new Set([
  '/delete-user',
  '/organization/delete',
  '/unlink-account',
  '/two-factor/enable',
  '/two-factor/disable',
  // The options carry the challenge the registration must answer, so asking
  // here covers `/passkey/verify-registration` too. Asking there as well
  // could refuse a passkey the device has already made.
  '/passkey/generate-register-options',
  '/passkey/delete-passkey',
])

/**
 * Asked each time, however lately the session confirmed: what can't be undone,
 * and taking a way to confirm away (which leaves the account less protected).
 */
export const CONFIRM_EACH_TIME_PATHS = new Set([
  '/delete-user',
  '/organization/delete',
  '/two-factor/disable',
  '/passkey/delete-passkey',
])

export const CONFIRM_FIRST = 'Confirm it’s you first'

/** Where a passkey is named: by the page as it is added, or by its owner later. */
export const PASSKEY_NAME_PATHS = new Set([
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
  '/passkey/update-passkey',
])
export const PASSKEY_NAME_MAX = 60
export const PASSKEY_NAME_RULE = `A passkey’s name is 1 to ${PASSKEY_NAME_MAX} characters, with no control characters`

/** A name as it would be kept: plain text of a sensible length. */
export function isPasskeyName(name: unknown): boolean {
  if (typeof name !== 'string') return false
  const trimmed = name.trim()
  return trimmed !== '' && trimmed.length <= PASSKEY_NAME_MAX && stripUnsafeText(name) === name
}

/**
 * Paths whose right answer proves a second step, and hands the browser a new
 * session for the one it had: a copy of the old cookie, taken before, never
 * becomes a confirmed one. better-auth swaps the session itself when a code
 * turns the authenticator on and when it is turned off; the hook swaps it for
 * the rest.
 */
export const SWAP_AFTER_PATHS = new Set([
  '/two-factor/verify-totp',
  '/two-factor/verify-backup-code',
  '/passkey/verify-registration',
])

/**
 * Paths that make a session which has just proved a second step. Turning the
 * authenticator off is not one: it proves nothing, so the session it swaps in
 * keeps the old one's confirmation (`TURN_OFF_PATH`).
 */
export const PROVING_PATHS = new Set(['/passkey/verify-authentication', ...SWAP_AFTER_PATHS])

export const TURN_OFF_PATH = '/two-factor/disable'
export const NOT_ON = 'The authenticator app isn’t on'
export const NO_NEW_SESSION = 'Adding a passkey doesn’t start a new session'

/** Paths that swap the session for a new one without anyone signing in. */
export const SESSION_SWAP_PATHS = new Set(['/two-factor/disable', ...SWAP_AFTER_PATHS])

/**
 * Where the first way to confirm is added. Nothing can ask someone with none
 * to confirm, so these ask for a recent sign-in instead: a session picked up
 * later can't put its own authenticator or passkey on the account.
 */
export const FIRST_WAY_PATHS = new Set(['/two-factor/enable', '/passkey/generate-register-options'])
export const SIGN_IN_AGAIN = 'SIGN_IN_AGAIN'
export const SIGN_IN_AGAIN_MESSAGE = 'Sign in again to set this up'

export const PASSKEY_SIGN_IN = '/passkey/verify-authentication'

/**
 * A session as the browser reads it: without its bearer token (the cookie is
 * httpOnly for a reason), the raw client address, or when it last confirmed.
 */
export function sessionAnswer(session: Record<string, unknown>): Record<string, unknown> {
  const { token: _token, ipAddress: _ipAddress, confirmedAt: _confirmedAt, ...rest } = session
  return rest
}

/** A passkey as the API answers it: never the key, the credential or its counter. */
export function passkeyAnswer(row: Record<string, unknown>) {
  return { id: row['id'], name: row['name'] ?? null, createdAt: row['createdAt'] ?? null }
}

export const SECOND_STEP_EVENTS: Record<string, SecondStepEvent> = {
  '/two-factor/disable': 'account.authenticator_off',
  '/passkey/verify-registration': 'account.passkey_add',
  '/passkey/delete-passkey': 'account.passkey_remove',
}
