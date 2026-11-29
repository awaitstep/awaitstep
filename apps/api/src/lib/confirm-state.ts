import type { DatabaseAdapter } from '@awaitstep/db'
import { CONFIRM_WINDOW_MS, needsConfirm, type ConfirmWays } from '@awaitstep/ir'

/**
 * What a session must confirm with (its authenticator app, a passkey) before a
 * sensitive change, or null: it has neither, or confirmed in the last minutes.
 */
export async function confirmRequired(
  db: DatabaseAdapter,
  session: { id: string; userId: string },
  now: Date = new Date(),
  windowMs: number = CONFIRM_WINDOW_MS,
): Promise<ConfirmWays | null> {
  const state = await db.getConfirmState(session.id, session.userId)
  if (state === null || !needsConfirm(state, now, windowMs)) return null
  return { authenticator: state.authenticator, passkey: state.passkey }
}

/** Whether the session signed in within the confirm window: as good as just having proved who it is. */
export function signedInRecently(
  session: { createdAt?: Date | string | null },
  now: Date = new Date(),
): boolean {
  return isRecent(session.createdAt ?? null, now)
}

function isRecent(at: Date | string | null, now: Date): boolean {
  if (at === null) return false
  const time = new Date(at).getTime()
  return !Number.isNaN(time) && now.getTime() - time <= CONFIRM_WINDOW_MS
}

/**
 * The check on better-auth's sensitive paths: what the session must confirm
 * with, and, for someone with no way to confirm yet, whether adding the first
 * one needs a new sign-in (the session neither signed in nor confirmed in the
 * last minutes).
 */
export async function secondStepCheck(
  db: DatabaseAdapter,
  session: { id: string; userId: string; createdAt: Date | string },
  now: Date = new Date(),
  windowMs: number = CONFIRM_WINDOW_MS,
): Promise<{ ways: ConfirmWays | null; signInAgain: boolean }> {
  const state = await db.getConfirmState(session.id, session.userId)
  if (state === null) return { ways: null, signInAgain: false }
  if (state.authenticator || state.passkey) {
    const ways = needsConfirm(state, now, windowMs)
      ? { authenticator: state.authenticator, passkey: state.passkey }
      : null
    return { ways, signInAgain: false }
  }
  return {
    ways: null,
    signInAgain: !isRecent(session.createdAt, now) && !isRecent(state.confirmedAt, now),
  }
}
