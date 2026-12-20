// What a deployed function says of one of its own calls: the one rule for the function that sends the
// report and the app that takes it. A call is over when it is reported, so a report is sent once and
// changes nothing that is already recorded.
import {
  ERROR_MESSAGE_CHARS,
  ERROR_NAME_CHARS,
  isSafeText,
  OUTPUT_CHARS,
  type ErrorInfo,
} from './wire.js'

/**
 * How a call reached the function: its schedule, another workflow or function, or anything else that
 * reached its URL. A call the app made is one of the last kind, and says it is the app's with its ticket.
 */
export type CallReportTrigger = 'schedule' | 'workflow' | 'direct'

/** Says which kind of signed request this is, on the address deliveries are posted to. */
export const REPORT_KIND_HEADER = 'x-awaitstep-report'
export const CALL_REPORT_KIND = 'call'

/**
 * The app's own calls carry a ticket in this header, signed by the app: the app records those itself. The
 * function's reporter hands it back with its report, so the app keeps no second run of the call, and
 * takes it off the request before the function's own code is given it.
 */
export const CALL_TICKET_HEADER = 'x-awaitstep-run-ticket'

/** The most of a call's body that is kept: characters of its text. Longer, none of it is. */
export const CALL_PARAMS_CHARS = 100 * 1024
export const CALL_TICKET_CHARS = 2048
export const CALL_CONTENT_TYPE_CHARS = 255
export const CALL_STATUS_TEXT_CHARS = 128
/** A report's body is refused past this, before it is parsed. */
export const CALL_REPORT_BODY_BYTES = 600 * 1024

/** The id a function gives a call it reports. */
export const CALL_ID = /^call_[A-Za-z0-9_-]{12,64}$/

/** How far ahead of the receiver's clock a call may say it began. */
const AHEAD_MS = 5 * 60_000
/** The longest a call may say it took: past any limit a platform sets on one. */
const MAX_DURATION_MS = 24 * 3_600_000

export interface CallReport {
  v: 1
  /** The function's own id for the call. */
  runId: string
  /** What the call carried as the app's ticket, whoever wrote it; null for a call with none. */
  ticket: string | null
  trigger: CallReportTrigger
  startedAt: number
  durationMs: number
  /** The call's body as text; null for none, or one too long to keep. */
  params: string | null
  contentType: string | null
  /** The answer's HTTP status; null where there was none (a schedule's run, a call that threw). */
  responseStatus: number | null
  statusText: string
  /** The answer's body, or a schedule run's result as JSON, cut at `OUTPUT_CHARS`. */
  output: string | null
  /** What the call threw. */
  error: ErrorInfo | null
}

/** A new id for a call a function reports. */
export function newCallId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(15))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `call_${btoa(binary).replaceAll('+', '-').replaceAll('/', '_')}`
}

const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length <= max && isSafeText(v)
const whole = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max
const orNull = (v: unknown, ok: (x: unknown) => boolean) => v === null || ok(v)

/**
 * What arrived, as a report a function sends: null for anything else. Only the fields of a report are
 * read, each once, so nothing else it carries is kept.
 */
export function checkCallReport(given: unknown, now: number): CallReport | null {
  if (!given || typeof given !== 'object' || Array.isArray(given)) return null
  const g = given as Record<string, unknown>
  const error = g.error
  const said =
    error && typeof error === 'object' && !Array.isArray(error)
      ? {
          name: (error as Record<string, unknown>).name,
          message: (error as Record<string, unknown>).message,
        }
      : error
  const report = {
    v: g.v,
    runId: g.runId,
    ticket: g.ticket,
    trigger: g.trigger,
    startedAt: g.startedAt,
    durationMs: g.durationMs,
    params: g.params,
    contentType: g.contentType,
    responseStatus: g.responseStatus,
    statusText: g.statusText,
    output: g.output,
    error: said,
  }
  const ok =
    report.v === 1 &&
    typeof report.runId === 'string' &&
    CALL_ID.test(report.runId) &&
    orNull(report.ticket, (t) => text(t, CALL_TICKET_CHARS) && t !== '') &&
    (report.trigger === 'schedule' ||
      report.trigger === 'workflow' ||
      report.trigger === 'direct') &&
    whole(report.startedAt, now + AHEAD_MS) &&
    whole(report.durationMs, MAX_DURATION_MS) &&
    orNull(report.params, (p) => text(p, CALL_PARAMS_CHARS)) &&
    orNull(report.contentType, (c) => text(c, CALL_CONTENT_TYPE_CHARS)) &&
    orNull(report.responseStatus, (s) => whole(s, 999) && (s as number) >= 100) &&
    text(report.statusText, CALL_STATUS_TEXT_CHARS) &&
    orNull(report.output, (o) => text(o, OUTPUT_CHARS)) &&
    orNull(
      report.error,
      (e) =>
        !!e &&
        typeof e === 'object' &&
        text((e as ErrorInfo).name, ERROR_NAME_CHARS) &&
        text((e as ErrorInfo).message, ERROR_MESSAGE_CHARS),
    )
  return ok ? (report as CallReport) : null
}
