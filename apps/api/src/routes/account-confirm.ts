import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import { APIError } from 'better-auth/api'
import type { AppEnv } from '../types.js'
import type { Auth } from '../auth/config.js'
import { headersForAuth } from '../lib/client-ip.js'
import { auditAlertingOf, recordAccountEvent } from '../lib/audit.js'

/** Wrong codes in a row before codes are refused for a while. */
export const MAX_WRONG_CODES = 5
export const CODE_LOCK_MS = 15 * 60_000

const WRONG_CODE = 'That code isn’t right'
const NO_AUTHENTICATOR = 'No authenticator app is set up'

const WRONG_CODE_ERRORS = new Set(['INVALID_CODE', 'INVALID_BACKUP_CODE'])
const NOT_SET_UP_ERRORS = new Set(['TOTP_NOT_ENABLED', 'BACKUP_CODES_NOT_ENABLED'])

const confirmSchema = z.object({ code: z.string().min(1).max(64) })

function lockedMessage(lockedUntil: string | null, now: Date): string {
  if (!isAhead(lockedUntil, now)) return 'Too many wrong codes. Try again in a few minutes.'
  const minutes = Math.max(1, Math.ceil((Date.parse(lockedUntil) - now.getTime()) / 60_000))
  return `Too many wrong codes. Try again in ${minutes === 1 ? 'a minute' : `${minutes} minutes`}.`
}

function isAhead(time: string | null, now: Date): time is string {
  return time !== null && Date.parse(time) > now.getTime()
}

function errorCode(err: APIError): string {
  const body = err.body as { code?: unknown } | undefined
  return typeof body?.code === 'string' ? body.code : ''
}

/**
 * `POST /api/account/confirm`: a code from the authenticator app, or a
 * recovery code, proves a second step for this session. The first right code
 * after setting the app up also turns it on. A right code swaps the session
 * for a new one, so a copy of the old cookie is worth nothing. Wrong codes are counted per
 * person and lock for a while; better-auth's own code paths count nothing for
 * a signed-in session, so they are closed to the browser and called here.
 */
export function createAccountConfirm(auth: Auth) {
  const route = new Hono<AppEnv>()

  route.post('/', zValidator('json', confirmSchema), async (c) => {
    const db = c.get('db')
    const userId = c.get('userId')
    const sessionId = c.get('session')!.id
    const now = new Date()
    const state = await db.getConfirmState(sessionId, userId)
    if (!state) return c.json({ error: 'Not found' }, 404)
    if (isAhead(state.lockedUntil, now)) {
      return c.json({ error: lockedMessage(state.lockedUntil, now) }, 429)
    }

    const typed = c.req.valid('json').code.replace(/\s+/g, '')
    const isAppCode = /^\d{6}$/.test(typed)
    // Recovery codes are kept as `xxxxx-xxxxx`; one typed without the dash is the same code.
    const code = /^[A-Za-z0-9]{10}$/.test(typed) ? `${typed.slice(0, 5)}-${typed.slice(5)}` : typed
    // A recovery code stands in for the app only once the app is on.
    if (!isAppCode && !state.authenticator) return c.json({ error: WRONG_CODE }, 400)

    // The guess is taken before the code is checked, so a burst of them
    // can't all be checked ahead of the lock.
    const guess = await db.reserveConfirmGuess(userId, MAX_WRONG_CODES, CODE_LOCK_MS, now)
    if (!guess) {
      return state.authenticator
        ? c.json({ error: lockedMessage(null, now) }, 429)
        : c.json({ error: NO_AUTHENTICATOR }, 400)
    }

    const headers = headersForAuth(c.req.raw.headers, c.get('clientIp'))
    let answered: Headers
    try {
      const result = isAppCode
        ? await auth.api.verifyTOTP({ body: { code }, headers, returnHeaders: true })
        : await auth.api.verifyBackupCode({ body: { code }, headers, returnHeaders: true })
      answered = result.headers
    } catch (err) {
      if (!(err instanceof APIError)) throw err
      const reason = errorCode(err)
      if (NOT_SET_UP_ERRORS.has(reason)) return c.json({ error: NO_AUTHENTICATOR }, 400)
      // The same recovery code used twice at once: one of them loses.
      if (err.status === 'CONFLICT') return c.json({ error: 'Try that code again' }, 409)
      if (!WRONG_CODE_ERRORS.has(reason)) throw err
      return isAhead(guess.lockedUntil, now)
        ? c.json({ error: lockedMessage(guess.lockedUntil, now) }, 429)
        : c.json({ error: WRONG_CODE }, 400)
    }

    // A right code swaps the session for a new one, stamped as it is made
    // (the hook in auth/config.ts); the guesses start over here.
    await db.markSessionConfirmed(sessionId, userId, now)
    for (const cookie of answered.getSetCookie()) {
      c.header('Set-Cookie', cookie, { append: true })
    }
    if (!state.authenticator) {
      await recordAccountEvent(
        db,
        c.get('policy'),
        { event: 'account.authenticator_on', userId, ip: c.get('clientIp') },
        auditAlertingOf(c),
      )
    }
    return c.json({ ok: true })
  })

  return route
}
