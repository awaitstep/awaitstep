import { inputSourceOf, type HttpMethod } from '@awaitstep/ir'

/** How AwaitStep's own request reaches a Trigger node: its method, and the inputs where it reads them. */
export type TriggerRequest =
  | { ok: true; method: HttpMethod; body?: Uint8Array | string; query?: string }
  | { ok: false; error: string }

/** Said when a run's body isn't JSON: it is the run's params. */
export const NOT_JSON = 'The body must be JSON: it is the run’s params'

const QUERY_INPUTS =
  'This trigger reads its inputs from the URL: send a JSON object of plain values.'

function queryValue(value: unknown): string[] | null {
  if (value === null || value === undefined) return []
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)]
  }
  if (Array.isArray(value)) {
    const each = value.map(queryValue)
    return each.every((item) => item !== null && item.length <= 1)
      ? (each.flat() as string[])
      : null
  }
  return null
}

/**
 * The request AwaitStep sends a worker whose Trigger node listens on
 * `method`: a body as it was sent for POST, PUT and PATCH; for GET and
 * DELETE, a JSON object's values added to the query string. An event for
 * the built-in send-event route always goes as a POST body, which that route
 * reads before the trigger's method is judged.
 */
export function triggerRequestOf(
  method: HttpMethod,
  sent: { params: unknown; body?: Uint8Array | string; query?: string },
  isEvent = false,
): TriggerRequest {
  if (isEvent)
    return { ok: true, method: 'POST', ...(sent.body !== undefined && { body: sent.body }) }
  if (inputSourceOf(method) === 'body') {
    return { ok: true, method, ...(sent.body !== undefined && { body: sent.body }) }
  }
  const query = new URLSearchParams(sent.query)
  const { params } = sent
  if (params !== undefined && params !== null) {
    if (typeof params !== 'object' || Array.isArray(params))
      return { ok: false, error: QUERY_INPUTS }
    for (const [key, value] of Object.entries(params)) {
      const values = queryValue(value)
      if (values === null) return { ok: false, error: QUERY_INPUTS }
      for (const item of values) query.append(key, item)
    }
  }
  const text = query.toString()
  return { ok: true, method, ...(text && { query: text }) }
}
