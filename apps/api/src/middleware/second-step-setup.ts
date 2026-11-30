import { createMiddleware } from 'hono/factory'
import { SECOND_STEP_SETUP_MESSAGE, SECOND_STEP_SETUP_REQUIRED } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'

/** What someone with no second step still reaches: their own account, where they add one. */
const OPEN = ['/api/account', '/api/scope', '/api/me']

/**
 * An extension's `GET /me` says what it knows of the viewer themselves (an
 * install owner, say), which the dashboard reads to know where to send them
 * once their step is added: as open as `/api/me`. Only reads: a write there
 * still needs the step.
 */
const EXTENSION_ME = /^\/api\/ext\/[^/]+\/me$/

/**
 * An access policy that requires a second step: a person with neither a passkey
 * nor an authenticator app is told to add one before anything else. A key is
 * its own credential and passes.
 */
export const requireSecondStepSetup = createMiddleware<AppEnv>(async (c, next) => {
  const user = c.get('user')
  if (!user) return next()
  const path = c.req.path
  if (OPEN.some((open) => path === open || path.startsWith(`${open}/`))) return next()
  const reads = c.req.method === 'GET' || c.req.method === 'HEAD'
  if (reads && EXTENSION_ME.test(path)) return next()
  if (await c.get('policy').access.secondStepMissing(user)) {
    return c.json({ error: SECOND_STEP_SETUP_MESSAGE, code: SECOND_STEP_SETUP_REQUIRED }, 403)
  }
  return next()
})
