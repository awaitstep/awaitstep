import { boundedText } from '@awaitstep/sdk'
import type { SendResult } from './types.js'

/** How long one try may take, the answer included. */
export const SEND_TIMEOUT_MS = 10_000
/** A server that asks to wait longer than this is not waited for: the backup is told instead. */
const MAX_RETRY_AFTER_MS = 5 * 60_000
/** Enough of an answer to read a status from. */
const ANSWER_LIMIT = 4_096

export interface PostRequest {
  fetch: typeof fetch
  url: string
  headers?: Record<string, string>
  /** Sent as it is, so what was signed is what arrives. */
  body: string
  /** Who is written to, for the sentence: `Slack`, or the webhook's host. Never the address. */
  to: string
  /** What an answer means that is this service's own; null for the usual reading. */
  explain?: (status: number, text: string) => SendResult | null
}

function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after')
  if (!header) return undefined
  const seconds = Number(header)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now()
  return Number.isFinite(ms) && ms >= 0 ? ms : undefined
}

/** 429, with how long to wait when that is short enough to be worth it. */
export function limited(to: string, waitMs: number | undefined): SendResult {
  const reason = `${to} is limiting messages right now.`
  if (waitMs === undefined) return { ok: false, reason, retry: true }
  if (waitMs > MAX_RETRY_AFTER_MS) return { ok: false, reason }
  return { ok: false, reason, retry: true, retryAfterMs: waitMs }
}

function reading(status: number, to: string, response: Response): SendResult {
  if (status >= 200 && status < 300) return { ok: true }
  if (status === 429) return limited(to, retryAfterMs(response))
  if (status >= 300 && status < 400) {
    return { ok: false, reason: `${to} redirects to another address. Use that one.` }
  }
  return { ok: false, reason: `${to} answered with an error (${status}).`, retry: status >= 500 }
}

/** The error's own code, or its cause's: undici wraps what the socket said. */
function failureName(error: unknown): string {
  const cause = (error as { cause?: { name?: unknown } } | null)?.cause
  const names = [(error as { name?: unknown } | null)?.name, cause?.name]
  return names.filter((name) => typeof name === 'string').join(' ')
}

/** Posts JSON once. Every way it can fail is an answer, and none of them holds the address. */
export async function postJson(request: PostRequest): Promise<SendResult> {
  const { to } = request
  try {
    const response = await request.fetch(request.url, {
      method: 'POST',
      headers: {
        ...request.headers,
        'content-type': 'application/json',
        'user-agent': 'AwaitStep',
      },
      body: request.body,
      // Another address was never checked, nor meant to see the headers.
      redirect: 'manual',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })
    if (!request.explain) {
      await response.body?.cancel().catch(() => {})
      return reading(response.status, to, response)
    }
    const text = (await boundedText(response.body, ANSWER_LIMIT)) ?? ''
    return request.explain(response.status, text) ?? reading(response.status, to, response)
  } catch (error) {
    const name = failureName(error)
    if (name.includes('PrivateAddressError')) {
      return {
        ok: false,
        reason: `${to} is on a private network, which this instance doesn’t allow.`,
      }
    }
    return {
      ok: false,
      reason: /Timeout|Abort/.test(name)
        ? `${to} didn’t answer within ${SEND_TIMEOUT_MS / 1000} seconds.`
        : `Couldn’t reach ${to}.`,
      retry: true,
    }
  }
}

/** For a channel whose secrets this server can't read, or that has none. */
export const UNREADABLE: SendResult = {
  ok: false,
  reason: 'The saved details can’t be read. Enter them again.',
}
