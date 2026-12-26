import { nanoid } from 'nanoid'
import type { CallReportOutcome, DatabaseAdapter } from '@awaitstep/db'
import { checkCallReport, type CallReport } from '@awaitstep/sdk'
import type { AppEmails, RunInBackground } from '../types.js'
import { isOwnCall } from './call-ticket.js'
import { errorForLog } from './log-error.js'
import { createLogger } from './logger.js'
import { asParams, failureMessage } from './run-record.js'
import { tellRunFailed, type FailureAlerting } from './run-failure.js'
import type { ReportClaims } from './run-report-token.js'

const log = createLogger('call-reports')

/**
 * How long after a call ended its report may still arrive. A function reports as soon as it has answered,
 * and tries a few times: past this the report is of some other time than it says.
 */
export const CALL_REPORT_FRESH_MS = 15 * 60_000

export interface TakeCallReportDeps {
  db: DatabaseAdapter
  emails: AppEmails | undefined
  runInBackground: RunInBackground
  /** The organization's channels; absent, only the Inbox and email tell of a failure. */
  alerting?: FailureAlerting
  /** What the app signs its tickets with. */
  secret: string
}

/**
 * What arrived, as a report a function sends of a call that has just ended: null for anything else. The one
 * check for every way a report reaches the app.
 */
export function functionCallReport(given: unknown, now: number): CallReport | null {
  const report = checkCallReport(given, now)
  if (!report) return null
  return report.startedAt + report.durationMs >= now - CALL_REPORT_FRESH_MS ? report : null
}

const JSON_TYPE = /^application\/json\s*(;|$)/i

/** How the call came out, as its run says it: the same reading the app gives a call it made itself. */
function outcomeOf(report: CallReport): { status: 'complete' | 'errored'; error: string | null } {
  if (report.error) return { status: 'errored', error: JSON.stringify(report.error) }
  const status = report.responseStatus
  if (status === null || (status >= 200 && status < 300)) return { status: 'complete', error: null }
  const answered = `Answered ${status}${report.statusText ? ` ${report.statusText}` : ''}`
  return { status: 'errored', error: JSON.stringify({ name: 'HttpStatus', message: answered }) }
}

/**
 * How long the call took by the function's own clock, or null where that clock counted nothing: it stands
 * still while the function's code runs, so a call that waited on nothing is not measured, not instant.
 */
const tookMs = (report: CallReport): number | null =>
  report.durationMs > 0 ? report.durationMs : null

/** A call the app made itself: it is recorded where it was made, so its report adds nothing. */
export const OWN_CALL = { taken: true, own: true } as const

/**
 * Whether the function's watchers are told of a failed call. One that threw or answered 5xx is the
 * function's failure, however it was reached. A 4xx to a request from outside (a wrong address, a bad
 * body, no key) is that caller's to put right: recorded, and no one is told. A schedule has no caller.
 */
function tellsWatchers(report: CallReport): boolean {
  if (report.error || report.trigger === 'schedule') return true
  return report.responseStatus !== null && report.responseStatus >= 500
}

/**
 * Records a call its own function reported, and tells the function's watchers when it failed. Whose call
 * it is comes from the claims the report was signed under, and the run's id is made here: no report
 * chooses one. A report that hands back the app's own ticket is of a call the app made and recorded, and
 * is kept no second time; a ticket that is not this app's, or not this function's, counts for nothing.
 */
export async function takeCallReport(
  { db, emails, runInBackground, secret, alerting }: TakeCallReportDeps,
  claims: ReportClaims,
  report: CallReport,
  now = Date.now(),
): Promise<CallReportOutcome | typeof OWN_CALL> {
  if (await isOwnCall(secret, report.ticket, claims.workflowId, report.startedAt)) return OWN_CALL
  const { status, error } = outcomeOf(report)
  // Kept as the app keeps a call's body: JSON as sent, with no type; any other text with its type.
  const params = report.params === null ? null : asParams(report.params)
  const asJson = report.contentType === null || JSON_TYPE.test(report.contentType)
  const outcome = await db.recordCallReport({
    organizationId: claims.organizationId,
    workflowId: claims.workflowId,
    connectionId: claims.connectionId,
    key: claims.key,
    versionId: claims.versionId,
    versionNumber: claims.versionNumber,
    at: new Date(now).toISOString(),
    run: {
      id: nanoid(),
      instanceId: report.runId,
      trigger: report.trigger,
      params,
      contentType: params === null || asJson ? null : report.contentType,
      status,
      output: report.output,
      error,
      responseStatus: report.responseStatus,
      durationMs: tookMs(report),
      startedAt: new Date(report.startedAt).toISOString(),
      endedAt: new Date(report.startedAt + report.durationMs).toISOString(),
    },
  })
  if (outcome.taken && outcome.added && status === 'errored' && tellsWatchers(report)) {
    runInBackground(
      tellFailed(db, claims, outcome.runId, error, emails, alerting).catch((err) =>
        log.warn('A failed call was not told', { runId: outcome.runId, ...errorForLog(err) }),
      ),
    )
  }
  return outcome
}

async function tellFailed(
  db: DatabaseAdapter,
  claims: ReportClaims,
  runId: string,
  error: string | null,
  emails: AppEmails | undefined,
  alerting: FailureAlerting | undefined,
): Promise<void> {
  const target = await db.getWorkflowFailurePlace(claims.workflowId, claims.organizationId)
  if (!target) return
  await tellRunFailed(
    db,
    {
      place: target.place,
      workflowId: claims.workflowId,
      workflowName: target.workflowName,
      runId,
      call: { errorMessage: failureMessage(error) },
    },
    null,
    emails,
    alerting,
  )
}
