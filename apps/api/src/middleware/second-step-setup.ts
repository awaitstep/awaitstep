import { createMiddleware } from 'hono/factory'
import { SECOND_STEP_SETUP_MESSAGE, SECOND_STEP_SETUP_REQUIRED } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'

/** What someone with no second step still reaches: their own account, where they add one. */
const OPEN = ['/api/account', '/api/scope', '/api/me']

/**
 * An instance that requires a second step: a person with neither a passkey
 * nor an authenticator app is told to add one before anything else. A key is
 * its own credential and passes.
 */
export const requireSecondStepSetup = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user')
  if (!user) return next()
  const path = c.req.path
  if (OPEN.some((open) => path === open || path.startsWith(`${open}/`))) return next()
  if (await c.get('instanceRules').secondStepMissing(user)) {
    return c.json({ error: SECOND_STEP_SETUP_MESSAGE, code: SECOND_STEP_SETUP_REQUIRED }, 403)
  }
  return next()
})
