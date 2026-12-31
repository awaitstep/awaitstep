import { Hono, type Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import type { Auth } from '../auth/config.js'
import { errorForLog } from '../lib/log-error.js'
import { createLogger } from '../lib/logger.js'
import type { AppEnv } from '../types.js'
import { createAuthMiddleware, type AcceptedAuth } from './auth.js'
import { requireKeyPermission } from './key-permissions.js'
import { requireWorkflowAccess, resolveWorkflowScope } from './ownership.js'
import { requireProject } from './project.js'
import { requireSecondStepSetup } from './second-step-setup.js'

const log = createLogger('run-stream')

type GateEnv = { Bindings: { caller: Context<AppEnv> }; Variables: AppEnv['Variables'] }

/**
 * Lets a run's stream ask, while it is open, whether its request would still
 * be let in. The request's own gates answer, from its own address and
 * headers: the same middleware, run again, so the two cannot come apart. Two
 * things are left out: the limit on requests, which this is not one of, and
 * any sign of use (a session is not extended, a key not marked used).
 *
 * Mounted on the route after those gates; a gate added to it goes here too.
 */
export function runStreamAccess(auth: Auth, accepts?: AcceptedAuth) {
  const gate = new Hono<AppEnv>().basePath('/api')
  // Without one, a thrown query is printed as it is, its values with it.
  gate.onError((error, c) => {
    log.warn('Run stream access check failed', errorForLog(error))
    return c.body(null, 503)
  })
  gate.use('*', async (c, next) => {
    const { caller } = (c as unknown as Context<GateEnv>).env
    const policy = caller.get('policy')
    c.set('db', caller.get('db'))
    c.set('policy', policy)
    c.set('clientIp', caller.get('clientIp'))
    // An agent app's token is read as the request's was.
    c.set('oauthTokens', caller.get('oauthTokens'))
    c.set('agentToolCall', caller.get('agentToolCall'))
    // Read again, not carried over: a feature switched off ends open streams too.
    const startup = caller.get('startupDisabledFeatures')
    const since = await policy.disabledFeatures()
    c.set('startupDisabledFeatures', startup)
    c.set('disabledFeatures', since.length === 0 ? startup : new Set([...startup, ...since]))
    await next()
  })
  gate.use('*', createAuthMiddleware(auth, accepts, { recheck: true }))
  gate.use('*', requireSecondStepSetup)
  // A session's project, workspace and workflow in one read, as on the route itself.
  gate.use('/workflows/:workflowId/runs/*', resolveWorkflowScope)
  gate.use('/workflows/*', requireProject)
  gate.use('/workflows/:workflowId/runs/*', requireWorkflowAccess)
  gate.use('/workflows/:workflowId/runs/*', requireKeyPermission('runs', 'read'))
  gate.get('/workflows/:workflowId/runs/:runId/:stream{stream|live}', (c) => {
    const { caller } = (c as unknown as Context<GateEnv>).env
    // The same person, in the same place: what the stream reads was resolved for those.
    const same = (['userId', 'organizationId', 'projectId'] as const).every(
      (name) => c.get(name) === caller.get(name),
    )
    return c.body(null, same ? 204 : 403)
  })

  return createMiddleware<AppEnv>(async (c, next) => {
    const { url } = c.req
    const headers = new Headers(c.req.raw.headers)
    c.set('stillAllowed', async () => {
      const answer = await gate.fetch(new Request(url, { headers }), { caller: c })
      // Not a no: it could not be asked.
      if (answer.status >= 500) throw new Error('The access check failed')
      return answer.status === 204
    })
    await next()
  })
}
