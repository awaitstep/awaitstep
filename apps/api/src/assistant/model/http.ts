import { ModelError, type ModelProblem, type ModelTarget } from './types.js'

/** How long one answer may take, from the request to its last word. */
const ANSWER_MS = 20 * 60_000
/** The most bytes of a refusal that are read. */
const REFUSAL_MAX = 64 * 1024

/** The parts of a provider's refusal its cause is read from. */
export interface Refusal {
  status: number
  code?: string
  message: string
}

const TOO_LONG =
  /context.?(length|window)|prompt is too long|too many (input )?tokens|maximum context/i

/** Which problem a refusal is, by its status and code first; words only where a provider gives no code. */
export function problemOf({ status, code = '', message }: Refusal): ModelProblem {
  if (code === 'insufficient_quota' || code === 'billing_error' || status === 402) return 'credit'
  if (status === 401 || status === 403) return 'key'
  if (code === 'context_length_exceeded' || status === 413) return 'too-long'
  if (code === 'model_not_found' || status === 404) return 'model'
  if (status === 400 || status === 422) {
    if (/api.?key/i.test(message) && /\bvalid|invalid/i.test(message)) return 'key'
    if (/credit balance/i.test(message)) return 'credit'
    if (TOO_LONG.test(message)) return 'too-long'
    if (/tool|function.?call/i.test(message) && /support/i.test(message)) return 'no-tools'
    return 'request'
  }
  return 'busy'
}

/** An error body of the OpenAI kind; some services answer with a list of one, or plain text. */
export function readRefusal(status: number, text: string): Refusal {
  try {
    const parsed: unknown = JSON.parse(text)
    const body = (Array.isArray(parsed) ? parsed[0] : parsed) as {
      error?: { code?: unknown; type?: unknown; message?: unknown } | string
      message?: unknown
    }
    const error = body?.error
    if (error && typeof error === 'object') {
      const code = [error.code, error.type].find((c): c is string => typeof c === 'string')
      return { status, ...(code && { code }), message: String(error.message ?? text) }
    }
    return { status, message: String(error ?? body?.message ?? text) }
  } catch {
    return { status, message: text }
  }
}

/**
 * Posts `body` to the target and answers its event stream. A redirect is not
 * followed: it would take the key along to wherever it points.
 */
export async function postForEvents(
  target: ModelTarget,
  path: string,
  body: unknown,
  signal: AbortSignal,
  fetch: typeof globalThis.fetch,
): Promise<ReadableStream<Uint8Array>> {
  let res: Response
  const late = AbortSignal.timeout(ANSWER_MS)
  try {
    res = await fetch(`${target.address.replace(/\/+$/, '')}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/event-stream',
        ...(target.key && { authorization: `Bearer ${target.key}` }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, late]),
      redirect: 'manual',
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new ModelError('busy', error instanceof Error ? error.message : String(error), {
      cause: error,
    })
  }
  if (!res.ok || !res.body) {
    const text = await firstOf(res.body).catch(() => '')
    const refusal = readRefusal(res.status, text)
    throw new ModelError(problemOf(refusal), `HTTP ${res.status} ${refusal.message}`)
  }
  return res.body
}

/** The start of a body, as text: whoever sends more is not listened to. */
async function firstOf(body: ReadableStream<Uint8Array> | null): Promise<string> {
  if (!body) return ''
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    for (let read = 0; read < REFUSAL_MAX;) {
      const { done, value } = await reader.read()
      if (done) break
      read += value.length
      text += decoder.decode(value.subarray(0, REFUSAL_MAX), { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return text
}

/** A tool call's input as the model wrote it; null when it is not a JSON object. */
export function parseInput(text: string): unknown {
  // A call without arguments is written as nothing by some models.
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
