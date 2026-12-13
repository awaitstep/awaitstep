import type { ChallengedSignIn } from '@awaitstep/ir'
import type { AppExtension } from '../types.js'

/**
 * A proof asked of the browser before a sign-in starts (a CAPTCHA, say): the
 * install's own, from the one extension that sets it. Without one, a sign-in
 * starts as before. A passkey is never asked: it proves itself.
 */
export interface SignInChallenge {
  /**
   * Whether this attempt's answer holds. `token` is what the page sent in the
   * `x-sign-in-challenge` header, or null without one; an answer works once,
   * so the same token is never handed over as good twice by a sound check.
   * Throwing refuses the sign-in, as `false` does.
   */
  verify(attempt: {
    token: string | null
    /** The resolved client address, when the request came with one. */
    ip: string | null
    method: ChallengedSignIn
  }): Promise<boolean>
}

/** The better-auth paths a challenge is asked on, by the way in each starts. */
export const CHALLENGED_PATHS: Readonly<Record<string, ChallengedSignIn>> = {
  '/sign-in/magic-link': 'email-link',
  '/sign-in/social': 'social',
}

/** Shown when the answer is missing, used or wrong: the page asks for a new one. */
export const CHALLENGE_FAILED_MESSAGE =
  'We couldn’t check that this sign-in came from a person. Please try again.'

/** Longest answer handed to a check: a real one is far shorter, and nothing longer is worth a call. */
export const MAX_CHALLENGE_TOKEN = 4096

/** The one extension's challenge: two would leave no single answer, so that is refused. */
export function signInChallengeOf(
  extensions: readonly AppExtension[],
): SignInChallenge | undefined {
  const setting = extensions.filter((extension) => extension.signInChallenge)
  if (setting.length > 1) {
    throw new Error(
      `Only one extension may set the sign-in challenge; ${setting.map((e) => e.id).join(', ')} do`,
    )
  }
  return setting[0]?.signInChallenge
}
