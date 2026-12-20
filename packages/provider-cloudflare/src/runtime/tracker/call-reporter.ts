// A deployed function's own record of its calls, on Cloudflare: each one that finishes is sent to the app
// after it has been answered, however it was reached. Emitted into a deployed bundle as it is. Nothing
// here can fail a call, change its answer or hold it back.
import {
  CALL_CONTENT_TYPE_CHARS,
  CALL_PARAMS_CHARS,
  CALL_REPORT_BODY_BYTES,
  CALL_REPORT_KIND,
  CALL_STATUS_TEXT_CHARS,
  CALL_TICKET_CHARS,
  CALL_TICKET_HEADER,
  newCallId,
  REPORT_KIND_HEADER,
  type CallReport,
} from '#awaitstep/run-tracker/call-report'
import { reportCredentials, signedHeaders } from '#awaitstep/run-tracker/signing'
import {
  cutText,
  ERROR_MESSAGE_CHARS,
  ERROR_NAME_CHARS,
  OUTPUT_CHARS,
  safeText,
  valueText,
  type ErrorInfo,
} from '#awaitstep/run-tracker/wire'

/** What a function that reports its calls has in its `env`. */
interface ReporterEnv {
  AWAITSTEP_REPORT_URL?: string
  AWAITSTEP_REPORT_TOKEN?: string
}

interface Execution {
  waitUntil(promise: Promise<unknown>): void
}

interface ReportTarget {
  url: string
  credentials: { key: string; secret: string }
}

/**
 * A call from another workflow or function says how deep its caller is in this header: the runtime's
 * `AWAITSTEP_CALL_DEPTH_HEADER`, which a test holds this to.
 */
export const CALL_DEPTH_HEADER = 'x-awaitstep-call-depth'
/** Bytes of a body read before it is given up on: every character of the kept text, at its longest. */
const BODY_BYTES = 4 * CALL_PARAMS_CHARS
/** How long a call's own body is read for, from when the call began. */
const REQUEST_READ_MS = 10_000
/** How long an answer's body is read for: one that streams on is kept as far as it got. */
const ANSWER_READ_MS = 5_000
const SEND_MS = 8_000
/** A report is tried this many times, further apart each time, while there is time left for it. */
const SEND_TRIES = 3
/** How long after a call is over its report may take: a little less than a Worker is left to finish in. */
const REPORT_MS = 25_000
/**
 * The requests one running copy of the function reports in a minute: as many as the app keeps of one
 * function's in that time. Anyone can send a public address requests, and past this none of them costs the
 * app, or the function, a report.
 */
const REPORTS_PER_MINUTE = 120
const room = { until: 0, used: 0, back: 0 }

function hasRoom(now: number): boolean {
  if (now >= room.until) {
    room.until = now + 60_000
    room.used = 0
    room.back = 0
  }
  return ++room.used <= REPORTS_PER_MINUTE
}

/**
 * Gives back the room of a request that needed no report after all, so that requests for other paths (a
 * browser's /favicon.ico, a scanner's guesses) take none from the function's real calls. No more than a
 * minute's worth is given back: a flood of them still ends in requests passed straight through. `minute`
 * is the one the room was taken in (`room.until` then): room is never given back to a later one.
 */
function roomBack(minute: number): void {
  if (minute !== room.until || room.back >= REPORTS_PER_MINUTE || room.used <= 0) return
  room.back++
  room.used--
}

/**
 * The request as the function's own code is given it: without the app's ticket, which is only the app's
 * to read. Code that passes its headers on, or logs them, has none to hand to anyone.
 */
function withoutTicket(request: Request): Request {
  try {
    const passed = new Request(request)
    passed.headers.delete(CALL_TICKET_HEADER)
    return passed
  } catch {
    return request
  }
}

function targetOf(env: unknown): ReportTarget | null {
  const own = (env ?? {}) as ReporterEnv
  const credentials = reportCredentials(own.AWAITSTEP_REPORT_TOKEN)
  return own.AWAITSTEP_REPORT_URL && credentials
    ? { url: own.AWAITSTEP_REPORT_URL, credentials }
    : null
}

/**
 * A body's text, read no further than `limit` bytes and no longer than `forMs`. `whole`: it was read to
 * its end. What is left unread is let go.
 */
async function readText(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
  forMs: number,
  dropped?: Promise<null>,
): Promise<{ text: string; whole: boolean }> {
  if (!body) return { text: '', whole: true }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let whole = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), forMs)
  })
  try {
    for (;;) {
      const next = await Promise.race([reader.read(), late, ...(dropped ? [dropped] : [])])
      if (next === null) break
      if (next.done) {
        whole = true
        break
      }
      const room = limit - size
      if (next.value.byteLength > room) {
        chunks.push(next.value.subarray(0, room))
        break
      }
      chunks.push(next.value)
      size += next.value.byteLength
    }
  } catch {
    // A body that fails mid-way is kept as far as it was read.
  } finally {
    if (timer) clearTimeout(timer)
    // Not waited for: a copy's reader is let go only once the body it was copied from is done with too,
    // which is the function's code and its caller's to do.
    if (!whole) void reader.cancel().catch(() => {})
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0))
  let at = 0
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.byteLength
  }
  return { text: new TextDecoder().decode(all), whole }
}

/** A request's query string as the inputs it carried: a JSON object, a name given twice as a list. */
function queryParams(url: string): string | null {
  try {
    const said: Record<string, string | string[]> = Object.create(null)
    let any = false
    for (const [name, value] of new URL(url).searchParams) {
      any = true
      const had = said[name]
      said[name] = had === undefined ? value : Array.isArray(had) ? [...had, value] : [had, value]
    }
    if (!any) return null
    const text = JSON.stringify(said)
    return text.length <= CALL_PARAMS_CHARS ? safeText(text) : null
  } catch {
    return null
  }
}

/**
 * What the call was made with: its body as text and its type, or with no body the inputs in its query
 * string, as the app keeps a call it makes that way. A body too long to keep is not kept in part. The body
 * is copied before anything is awaited, so before the function's own code reads it. `dropped` settles
 * once the copy is not wanted after all: its reading stops there.
 */
async function keptRequest(
  request: Request,
  dropped: Promise<null>,
): Promise<Pick<CallReport, 'params' | 'contentType'>> {
  try {
    if (!request.body) return { params: queryParams(request.url), contentType: null }
    const copy = request.clone()
    const type = copy.headers.get('content-type')
    const contentType = type && type.length <= CALL_CONTENT_TYPE_CHARS ? safeText(type) : null
    const { text, whole } = await readText(copy.body, BODY_BYTES, REQUEST_READ_MS, dropped)
    const kept = whole && text !== '' && text.length <= CALL_PARAMS_CHARS ? safeText(text) : null
    return { params: kept, contentType: kept === null ? null : contentType }
  } catch {
    // A body that cannot be copied or read is not kept.
    return { params: null, contentType: null }
  }
}

/** An answer's body as it is kept: its text, cut at the most an output may be. */
async function keptAnswer(copy: Response | null): Promise<string | null> {
  if (!copy) return null
  try {
    const { text } = await readText(copy.body, 4 * OUTPUT_CHARS, ANSWER_READ_MS)
    return text === '' ? null : safeText(cutText(text, OUTPUT_CHARS))
  } catch {
    return null
  }
}

function errorOf(thrown: unknown): ErrorInfo {
  const said = { name: 'Error', message: '' }
  try {
    const error = thrown as { name?: unknown; message?: unknown } | null
    if (typeof error?.name === 'string') said.name = error.name
    said.message = typeof error?.message === 'string' ? error.message : String(thrown)
  } catch {
    // A thrown value that cannot be read still fails the call.
  }
  return {
    name: safeText(cutText(said.name, ERROR_NAME_CHARS)),
    message: safeText(cutText(said.message, ERROR_MESSAGE_CHARS)),
  }
}

const bytesOf = (text: string) => new TextEncoder().encode(text).byteLength

/**
 * A report as it is sent, no longer than the app reads. Text counts for more bytes than characters, so one
 * within every field's limit can still be too long: then it goes without the call's body, which leaves
 * room for everything else at its longest.
 */
function bodyOf(report: CallReport): string {
  const body = JSON.stringify(report)
  if (bytesOf(body) <= CALL_REPORT_BODY_BYTES) return body
  return JSON.stringify({ ...report, params: null, contentType: null })
}

/**
 * Sends a report, signed with the deploy's token, no later than `until`. Tried again only where another
 * try could be taken.
 */
async function send(target: ReportTarget, report: CallReport, until: number): Promise<void> {
  try {
    const body = bodyOf(report)
    for (let attempt = 0; attempt < SEND_TRIES; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt))
      const left = until - Date.now()
      if (left < 1_000) return
      const abort = new AbortController()
      const timer = setTimeout(() => abort.abort(), Math.min(SEND_MS, left))
      try {
        const res = await fetch(target.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            [REPORT_KIND_HEADER]: CALL_REPORT_KIND,
            ...(await signedHeaders(target.credentials, 'call-report', body)),
          },
          body,
          // Never followed: a redirect would hand the report, bodies and all, to wherever it points.
          redirect: 'manual',
          signal: abort.signal,
        })
        await res.body?.cancel().catch(() => {})
        // Taken, refused for good, or over the deploy's rate: none of them is helped by another try.
        if (res.status < 500) return
      } catch {
        // Not reached: tried again.
      } finally {
        clearTimeout(timer)
      }
    }
  } catch (err) {
    console.error('call report', err instanceof Error ? err.message : String(err))
  }
}

function later(execution: Execution | undefined, work: () => Promise<void>): void {
  try {
    execution?.waitUntil(work().catch(() => {}))
  } catch {
    // The call is not this code's to fail.
  }
}

/** How a call ended: its answer, or what it threw. */
type CallOutcome = Pick<CallReport, 'responseStatus' | 'statusText' | 'output' | 'error'>
/** What is known of a call as it begins. */
type CallStart = Pick<CallReport, 'ticket' | 'trigger' | 'startedAt'>

/** How long is waited on a timer for the clock to move on. */
const CLOCK_WAIT_MS = 5
/** How long a look in the cache is waited on, where the timer moved nothing. */
const CACHE_LOOK_MS = 50

/** Looks in the cache for nothing in particular: something outside the code to wait on, for a short while. */
async function cacheLook(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const cache = (
      globalThis as { caches?: { default?: { match(key: string): Promise<unknown> } } }
    ).caches?.default
    if (!cache) return
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, CACHE_LOOK_MS)
    })
    await Promise.race([cache.match('https://clock.awaitstep.invalid/'), late])
  } catch {
    // No cache to look in: the clock stays where it was.
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * When a call ended, and how long it took. The platform's clock stands still while code runs and moves on
 * only when something outside the code happens, so a call that waited on nothing reads the same time at
 * its end as at its start. Then a short timer is waited on and the clock read again: what it shows past
 * the timer's own length is the call's time, and a call it shows as shorter than a millisecond is given
 * one. Where no timer moves the clock a look in the cache is tried, whose own time cannot be told from the
 * call's. A clock nothing moved leaves the call unmeasured (0). A call that waited on anything has a clock
 * that moved already, and none of this is done.
 */
async function ended(startedAt: number): Promise<{ now: number; durationMs: number }> {
  const first = Date.now()
  if (first !== startedAt) return { now: first, durationMs: Math.max(0, first - startedAt) }
  await new Promise((resolve) => setTimeout(resolve, CLOCK_WAIT_MS))
  const waited = Date.now()
  if (waited !== startedAt) {
    return { now: waited, durationMs: Math.max(1, waited - startedAt - CLOCK_WAIT_MS) }
  }
  await cacheLook()
  const last = Date.now()
  return { now: last, durationMs: Math.max(0, last - startedAt) }
}

/**
 * Reports a call that is over as of now, once what it was made with and what it gave back have been read.
 * How long it took is counted to when it ended, before any of that reading: none of it is the call's own
 * time.
 */
function reportEnded(
  target: ReportTarget,
  execution: Execution,
  start: CallStart,
  sent: Promise<Pick<CallReport, 'params' | 'contentType'>>,
  outcome: () => Promise<CallOutcome>,
): void {
  later(execution, async () => {
    const { now, durationMs } = await ended(start.startedAt)
    const report = { v: 1 as const, runId: newCallId(), ...start, durationMs }
    await send(target, { ...report, ...(await sent), ...(await outcome()) }, now + REPORT_MS)
  })
}

const threw = (error: unknown): CallOutcome => ({
  responseStatus: null,
  statusText: '',
  output: null,
  error: errorOf(error),
})

/** An answer as a call's outcome. Copied at once, before whoever was answered reads it. */
function answered(response: Response): () => Promise<CallOutcome> {
  let copy: Response | null = null
  try {
    copy = response.body ? response.clone() : null
  } catch {
    // A body already read by the handler is not kept.
  }
  const responseStatus = response.status
  const statusText = safeText(cutText(response.statusText, CALL_STATUS_TEXT_CHARS))
  return async () => ({ responseStatus, statusText, output: await keptAnswer(copy), error: null })
}

type FetchHandler = (
  request: Request,
  env: unknown,
  execution: Execution,
  ...rest: unknown[]
) => Response | Promise<Response>

/**
 * A function's handlers, so that every request it answers or fails is reported: one from another workflow
 * or function as such, any other as reaching its URL. What a request carries as the app's ticket is handed
 * back with the report, unread: only the app can tell its own, and a call it made it has recorded itself.
 * The function's own code is given the request without it.
 *
 * `turnedAway` tells an answer to a request that was not for the function (another path, another method,
 * no HTTP at all): nothing ran, and no run is reported for it.
 */
export function reportedHandlers<H extends object>(
  handlers: H,
  options: { turnedAway?: (response: Response) => boolean } = {},
): H {
  const inner = (handlers as { fetch?: FetchHandler }).fetch
  if (!inner) return handlers
  return {
    ...handlers,
    async fetch(request: Request, env: unknown, execution: Execution, ...rest: unknown[]) {
      const target = targetOf(env)
      const said = request.headers.get(CALL_TICKET_HEADER)
      if (!target || typeof execution?.waitUntil !== 'function' || !hasRoom(Date.now())) {
        return inner.call(
          handlers,
          said ? withoutTicket(request) : request,
          env,
          execution,
          ...rest,
        )
      }
      const start: CallStart = {
        ticket: said && said.length <= CALL_TICKET_CHARS ? safeText(said) : null,
        trigger: request.headers.has(CALL_DEPTH_HEADER) ? 'workflow' : 'direct',
        startedAt: Date.now(),
      }
      const minute = room.until
      let drop = (): void => {}
      const dropped = new Promise<null>((resolve) => (drop = () => resolve(null)))
      // Copied first: the request handed on takes the body with it.
      const sent = keptRequest(request, dropped)
      const passed = said ? withoutTicket(request) : request
      let response: Response
      try {
        response = await inner.call(handlers, passed, env, execution, ...rest)
      } catch (error) {
        reportEnded(target, execution, start, sent, async () => threw(error))
        throw error
      }
      // A socket handed over is no answer to keep, and its response cannot be copied.
      if (!(response instanceof Response) || response.status === 101) return response
      if (options.turnedAway?.(response)) {
        roomBack(minute)
        drop()
        return response
      }
      reportEnded(target, execution, start, sent, answered(response))
      return response
    },
  } as H
}

/**
 * One run of a schedule, reported with what it gave back or threw. `params` are the schedule's own. A run
 * that gave back a response (a schedule that calls the function's own handler) is kept as that answer.
 */
export async function reportedSchedule<T>(
  env: unknown,
  execution: Execution | undefined,
  params: unknown,
  run: () => T | Promise<T>,
): Promise<T> {
  const target = targetOf(env)
  if (!target || !execution || typeof execution.waitUntil !== 'function') return run()
  const start: CallStart = { ticket: null, trigger: 'schedule', startedAt: Date.now() }
  // One character past the most that is kept tells a text that was cut, which is no longer its JSON.
  const text = valueText(params, CALL_PARAMS_CHARS + 1)
  const sent = Promise.resolve({
    params: text !== null && text.length <= CALL_PARAMS_CHARS ? text : null,
    contentType: null,
  })
  let result: T
  try {
    result = await run()
  } catch (error) {
    reportEnded(target, execution, start, sent, async () => threw(error))
    throw error
  }
  const outcome =
    result instanceof Response
      ? answered(result)
      : async () => ({
          responseStatus: null,
          statusText: '',
          output: valueText(result, OUTPUT_CHARS),
          error: null,
        })
  reportEnded(target, execution, start, sent, outcome)
  return result
}
