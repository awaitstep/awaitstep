import { describeUserAgent } from '@awaitstep/ir'

// What the second-step screens say and hand out, apart from the screens.

function secretOf(totpURI: string): string {
  try {
    return new URL(totpURI).searchParams.get('secret') ?? ''
  } catch {
    return ''
  }
}

/** The key to type into an authenticator app by hand, in groups of four; '' when the link has none. */
export function manualKey(totpURI: string): string {
  return (
    secretOf(totpURI)
      .match(/.{1,4}/g)
      ?.join(' ') ?? ''
  )
}

/** A typed code as the server reads it: no spaces. */
export function cleanCode(value: string): string {
  return value.replace(/\s+/g, '')
}

/** Whether a typed code could be one: six digits, or a recovery code. */
export function looksLikeCode(value: string): boolean {
  const code = cleanCode(value)
  return /^\d{6}$/.test(code) || /^[A-Za-z0-9]{5}-?[A-Za-z0-9]{5}$/.test(code)
}

/** The recovery codes as the text file and the clipboard carry them. */
export function recoveryCodesText(codes: readonly string[]): string {
  return ['AwaitStep recovery codes', 'Each code works once.', '', ...codes, ''].join('\n')
}

/** A new passkey's name: the browser and system it was made on ("Chrome on macOS"). */
export function passkeyName(userAgent: string | null | undefined): string {
  const { device } = describeUserAgent(userAgent)
  return device === 'Unknown device' ? 'Passkey' : device
}

// The browser's own prompt was closed or timed out: nothing went wrong.
const CANCELLED = new Set([
  'ERROR_CEREMONY_ABORTED',
  'AUTH_CANCELLED',
  'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY',
])

/** The browser failed or refused, not the server: the words for it are ours, whatever its status says. */
export function isBrowserFailure(error: { code?: string; status?: number }): boolean {
  return error.code?.startsWith('ERROR_') === true || error.code === 'UNKNOWN_ERROR'
}

/**
 * What to say when a passkey prompt didn't finish, or null when the person
 * closed it. The browser's own wording never reaches the page.
 */
export function passkeyProblem(
  error: { code?: string; message?: string; status?: number } | null | undefined,
  fallback: string,
): string | null {
  if (!error) return null
  if (error.code && CANCELLED.has(error.code)) return null
  if (error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return 'This device already has a passkey for your account.'
  }
  if (error.code === 'SESSION_NOT_FRESH') {
    return 'Sign in again to add a passkey: it needs a sign-in from today.'
  }
  // Other browser-side failures carry the browser's text; the server's reasons are ours.
  if (isBrowserFailure(error)) return fallback
  return error.message?.trim() || fallback
}

/**
 * Whether a passkey answered as someone other than the person signed in here.
 * Not knowing either side counts as someone else: a confirmation is only
 * taken from the same account.
 */
export function isAnotherPerson(
  signedInAs: string | null | undefined,
  answeredAs: string | null | undefined,
): boolean {
  return !signedInAs || !answeredAs || signedInAs !== answeredAs
}
