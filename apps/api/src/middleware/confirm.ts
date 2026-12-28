import { createMiddleware } from 'hono/factory'
import { CONFIRM_EACH_TIME_MS, CONFIRM_REQUIRED, CONFIRM_WINDOW_MS } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'
import { CONFIRM_FIRST } from '../auth/config.js'
import { confirmRequired, signedInRecently } from '../lib/confirm-state.js'

/**
 * Sensitive changes — access, credentials, the person's own data — ask a
 * person who has an authenticator app or a passkey to confirm with it first,
 * unless this session did in the last few minutes. Someone with neither, and
 * an access key, pass: a key is its own credential and is never a person at a
 * screen. The page answers the 403's `code` with the confirm dialog and sends
 * the request again.
 */
export const requireConfirmed = confirmGuard(CONFIRM_WINDOW_MS)

/**
 * The same, for what should not ride on an earlier confirmation (a copy of
 * everything the person has here): asked each time.
 */
export const requireConfirmedEachTime = confirmGuard(CONFIRM_EACH_TIME_MS)

function confirmGuard(windowMs: number) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const session = c.get('session')
    if (!session) return next()
    const ways = await confirmRequired(
      c.get('db'),
      { id: session.id, userId: c.get('userId') },
      new Date(),
      windowMs,
    )
    if (ways) return c.json({ error: CONFIRM_FIRST, code: CONFIRM_REQUIRED, ways }, 403)
    return next()
  })
}

/**
 * The same question for signing other sessions out, with one way past it: a
 * session that signed in within the last few minutes is not asked. Someone
 * else holding a session can lock the codes with wrong guesses; the owner
 * signs in again and can still throw that session out.
 */
export const requireConfirmedOrNewSignIn = createMiddleware<AppEnv>(async (c, next) => {
  const session = c.get('session')
  if (!session || signedInRecently(session)) return next()
  const ways = await confirmRequired(c.get('db'), { id: session.id, userId: c.get('userId') })
  if (ways) return c.json({ error: CONFIRM_FIRST, code: CONFIRM_REQUIRED, ways }, 403)
  return next()
})
