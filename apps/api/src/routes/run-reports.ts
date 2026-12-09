import { Hono, type Context } from 'hono'
import { boundedText, verifiedKey } from '@awaitstep/sdk'
import type { AppEnv } from '../types.js'
import { createBudget, tooManyRequests } from '../middleware/rate-limit.js'
import {
  DELIVERY_BODY_BYTES,
  REPORTS_PER_MINUTE,
  takeDelivery,
  trackerDelivery,
  type RunReports,
} from '../lib/run-reports.js'
import { reportClaimsOf, reportSigningSecret } from '../lib/run-report-token.js'
import type { SharedLimit } from '../lib/shared-limit.js'

const WINDOW_MS = 60_000

/**
 * Deployed workflows' run trackers deliver their runs here: each run and the steps that changed since the
 * last delivery that was taken. A delivery is signed with its deploy's token, which never travels; the
 * answer says how far the tracker's record was taken, so it sends from there on.
 */
export function runReportRoutes(reports: RunReports, shared?: SharedLimit) {
  // By the token's key, so one taken back uses up no other's.
  const budget = createBudget({
    windowMs: WINDOW_MS,
    max: reports.perMinute ?? REPORTS_PER_MINUTE,
  })
  const router = new Hono<AppEnv>()

  router.post('/', async (c) => {
    const now = Date.now()
    // Read no further than a delivery may be long, whatever the request says of its length.
    const body = await boundedText(c.req.raw.body, DELIVERY_BODY_BYTES)
    if (body === null) return c.json({ error: 'The delivery is too long.' }, 413)
    const signedBy = await verifiedKey(
      (payload) => reportSigningSecret(reports.secret, payload),
      (name) => c.req.header(name),
      'run-report',
      body,
      now,
    )
    const claims = signedBy ? reportClaimsOf(signedBy) : null
    if (!claims) return c.json({ error: 'Unauthorized' }, 401)
    if (!budget.take(claims.key, 1)) return tooMany(c)
    // The budget above is this copy's own count: on Workers every isolate has one.
    if (shared && !(await shared.take(claims.key))) return tooMany(c)

    let parsed: unknown
    try {
      parsed = JSON.parse(body)
    } catch {
      return c.json({ error: 'The delivery is not JSON.' }, 400)
    }
    const delivery = trackerDelivery(parsed, now)
    if (!delivery) {
      return c.json({ error: 'The delivery is not one a run tracker sends.' }, 400)
    }
    const taken = await takeDelivery(
      { db: c.get('db'), emails: c.get('emails'), runInBackground: c.get('runInBackground') },
      claims,
      delivery,
      now,
    )
    if (taken.taken) return c.json({ rev: delivery.rev }, 202)
    // The workflow or its account was deleted while its Worker went on running: nothing under this key is
    // ever kept again. Answered as taken, so the tracker stops sending it. A refusal is tried again for as
    // long as the tracker keeps the run, by every tracker deployed before one learned to give up.
    if (taken.why === 'gone') return c.json({ rev: delivery.rev }, 202)
    // The key was taken back (taken down from that account, or deployed anew).
    if (taken.why === 'key') return c.json({ error: 'Unauthorized' }, 401)
    return tooMany(c)
  })
  return router

  function tooMany(c: Context<AppEnv>) {
    c.header('Retry-After', String(WINDOW_MS / 1_000))
    return c.json({ error: tooManyRequests(WINDOW_MS) }, 429)
  }
}
