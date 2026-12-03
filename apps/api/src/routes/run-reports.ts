import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import type { AppEnv } from '../types.js'
import { zValidator } from '../lib/validation.js'
import { createBudget, tooManyRequests } from '../middleware/rate-limit.js'
import { REPORTS_PER_MINUTE, takeReport, type RunReports } from '../lib/run-reports.js'
import { readReportToken, type ReportClaims } from '../lib/run-report-token.js'

const WINDOW_MS = 60_000
const MAX_BODY_BYTES = 1_024

const instanceId = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}$/)
const reportSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('start'), instanceId }),
  z.object({
    type: z.literal('end'),
    instanceId,
    status: z.enum(['complete', 'errored']),
    error: z.object({ name: z.string().max(100), message: z.string().max(500) }).optional(),
  }),
])

/** Deployed workflows say here that a run started, or is over and how. Their token is the only way in. */
export function runReportRoutes(reports: RunReports) {
  // By the token's key, so one taken back uses up no other's.
  const budget = createBudget({
    windowMs: WINDOW_MS,
    max: reports.perMinute ?? REPORTS_PER_MINUTE,
  })
  const router = new Hono<AppEnv & { Variables: { reportClaims: ReportClaims } }>()

  router.use('/', async (c, next) => {
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1]
    const claims = token ? await readReportToken(reports.secret, token) : null
    if (!claims) return c.json({ error: 'Unauthorized' }, 401)
    if (!budget.take(claims.key, 1)) {
      return c.json({ error: tooManyRequests(WINDOW_MS) }, 429)
    }
    c.set('reportClaims', claims)
    return next()
  })
  router.post(
    '/',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: 'The report is too long.' }, 413),
    }),
    zValidator('json', reportSchema),
    async (c) => {
      const taken = await takeReport(
        {
          db: c.get('db'),
          emails: c.get('emails'),
          runInBackground: c.get('runInBackground'),
          queue: c.get('endedRuns'),
        },
        c.get('reportClaims'),
        c.req.valid('json'),
      )
      return taken ? c.body(null, 204) : c.json({ error: 'Unauthorized' }, 401)
    },
  )
  return router
}
