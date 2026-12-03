import { nanoid } from 'nanoid'
import type { DatabaseAdapter } from '@awaitstep/db'
import { createBudget } from '../middleware/rate-limit.js'
import type { AppEmails } from '../types.js'
import { readEndedRun, type EndedRun, type EndedRunQueue } from './ended-runs.js'
import { createLogger } from './logger.js'
import { errorForLog } from './log-error.js'
import type { ReportClaims } from './run-report-token.js'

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

/** What a deployed workflow says of one run: that it started, or that it is over and how. */
export type RunReport = { instanceId: string } & (
  | { type: 'start' }
  | {
      type: 'end'
      status: 'complete' | 'errored'
      /** What it failed with. */
      error?: { name: string; message: string }
    }
)

/** Lets work outlive the response it began in; the runtime's own where it would cut it off. */
export type RunInBackground = (work: Promise<unknown>) => void

/**
 * An end said of a run whose end was confirmed already is read again, since
 * one set going again outside ends a second time: this many a minute for a
 * workflow on an account, so a report said over and over costs no more reads.
 */
const REREADS_PER_MINUTE = 10
const rereads = createBudget({ windowMs: 60_000, max: REREADS_PER_MINUTE })

export interface TakeReportDeps {
  db: DatabaseAdapter
  emails: AppEmails | undefined
  runInBackground: RunInBackground
  queue: EndedRunQueue
}

/**
 * Records the run a report is about, if nothing has yet, with the status it
 * says: running at its start, and how it ended at its end. A run that says it
 * ended waits on the queue for its provider to be read: that confirms the
 * end, and saves its steps and output. False when the token's key no longer
 * holds, or the run would be one more than its workflow may add.
 */
export async function takeReport(
  { db, emails, runInBackground, queue }: TakeReportDeps,
  claims: ReportClaims,
  report: RunReport,
): Promise<boolean> {
  const now = Date.now()
  const told = {
    id: nanoid(),
    organizationId: claims.organizationId,
    workflowId: claims.workflowId,
    connectionId: claims.connectionId,
    key: claims.key,
    versionId: claims.versionId,
    versionNumber: claims.versionNumber,
    instanceId: report.instanceId,
    at: new Date(now).toISOString(),
  }
  const run = await db.recordReportedRun(
    report.type === 'start'
      ? { ...told, type: 'start' }
      : {
          ...told,
          type: 'end',
          status: report.status,
          ...(report.error && { error: JSON.stringify(report.error) }),
        },
  )
  if (!run) return false
  if (report.type !== 'end') return true
  if (!run.endUnconfirmed && !rereads.take(claims.key, 1)) return true
  const ended: EndedRun = {
    runId: run.id,
    workflowId: claims.workflowId,
    organizationId: claims.organizationId,
    connectionId: claims.connectionId,
  }
  queueEndRead({ db, emails, runInBackground, queue }, ended)
  return true
}

/**
 * Has the queue read an ended run's steps and output, and confirm its end. A
 * run it does not take keeps its end as it is, unconfirmed.
 */
export function queueEndRead(
  { db, emails, runInBackground, queue }: TakeReportDeps,
  ended: EndedRun,
): void {
  runInBackground(
    queue
      .add(ended, () => readEndedRun(db, ended, emails))
      .catch((err) =>
        log.warn('An ended run was not queued', { runId: ended.runId, ...errorForLog(err) }),
      ),
  )
}
