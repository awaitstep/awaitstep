import { nanoid } from 'nanoid'
import { TERMINAL_RUN_STATUSES, type DatabaseAdapter } from '@awaitstep/db'
import type { AppEmails } from '../types.js'
import { createBudget } from '../middleware/rate-limit.js'
import { createLogger } from './logger.js'
import { errorForLog } from './log-error.js'
import { pause } from './pause.js'
import type { ReportClaims } from './run-report-token.js'
import { syncRunById } from './run-sync.js'

const log = createLogger('run-reports')

export const RUN_REPORTS_PATH = '/api/run-reports'

/** Where deploys say their runs started and ended, and the key their tokens are signed with. */
export interface RunReports {
  /** The endpoint's full URL as a deployed Worker reaches it. */
  url: string
  secret: string
  /** Reports one workflow may make from one account in a minute; `REPORTS_PER_MINUTE` when unset. */
  perMinute?: number
}

export const REPORTS_PER_MINUTE = 3_000

export interface RunReport {
  type: 'start' | 'end'
  instanceId: string
}

/** Lets work outlive the response it began in; the runtime's own where it would cut it off. */
export type RunInBackground = (work: Promise<unknown>) => void

/** A run that reported its start is looked at once, should it never report its end. */
const CHECK_AFTER_START_MS = 60_000
/** One that reported its end, should the reads below not have it. */
const CHECK_AFTER_END_MS = 10_000
/** Its provider may take a moment to have the end too. */
const READ_AFTER_END_MS = [1_000, 3_000]
/** Reads made at once, per account and minute; past it, the due checks have them. */
const readsAtOnce = createBudget({ windowMs: 60_000, max: 100 })
/** Of those, one workflow's (by its key); and of these, for runs that had ended already. */
const workflowReadsAtOnce = createBudget({ windowMs: 60_000, max: 50 })
const rereadsAtOnce = createBudget({ windowMs: 60_000, max: 10 })

const ENDED: ReadonlySet<string> = new Set(TERMINAL_RUN_STATUSES)

export interface TakeReportDeps {
  db: DatabaseAdapter
  emails: AppEmails | undefined
  runInBackground: RunInBackground
}

/**
 * Records the run a report is about, if nothing has yet, and on its end reads
 * it. The report itself never ends a run: it only says to look. False when the
 * token's key no longer holds, or the run would be one more than its workflow
 * may add.
 */
export async function takeReport(
  { db, emails, runInBackground }: TakeReportDeps,
  claims: ReportClaims,
  report: RunReport,
): Promise<boolean> {
  const now = Date.now()
  const over = report.type === 'end'
  const run = await db.recordReportedRun({
    id: nanoid(),
    organizationId: claims.organizationId,
    workflowId: claims.workflowId,
    connectionId: claims.connectionId,
    key: claims.key,
    versionId: claims.versionId,
    versionNumber: claims.versionNumber,
    instanceId: report.instanceId,
    type: report.type,
    at: new Date(now).toISOString(),
    checkAt: new Date(now + (over ? CHECK_AFTER_END_MS : CHECK_AFTER_START_MS)).toISOString(),
  })
  if (!run) return false
  // One recorded as failed or terminated that says it is over again may have been set going
  // outside: it is read, whatever was recorded.
  const read =
    over &&
    (!ENDED.has(run.status) || (run.status !== 'complete' && rereadsAtOnce.take(claims.key, 1)))
  if (read) runInBackground(readWhenOver(db, claims, run.id, emails))
  return true
}

/** Never rejects: whatever it doesn't get, the run's due check does. */
async function readWhenOver(
  db: DatabaseAdapter,
  claims: ReportClaims,
  runId: string,
  emails: AppEmails | undefined,
): Promise<void> {
  try {
    for (const wait of READ_AFTER_END_MS) {
      await pause(wait, new AbortController().signal)
      if (!workflowReadsAtOnce.take(claims.key, 1)) return
      if (!readsAtOnce.take(claims.connectionId, 1)) return
      const detail = await syncRunById(db, runId, claims.workflowId, claims.organizationId, {
        emails,
      })
      if (!detail || ENDED.has(detail.status)) return
    }
  } catch (err) {
    log.warn('Reading a run that reported its end failed', { runId, ...errorForLog(err) })
  }
}
