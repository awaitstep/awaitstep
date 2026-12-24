import { expect, vi } from 'vitest'

export type Context = { config: Record<string, unknown>; env: Record<string, string> }
export type Output = Record<string, unknown>
export type Template = (ctx: Context) => Promise<Output>

/** Answers the node's one request with `body`, and records what was sent. */
export function mockFetch(body: unknown, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  const fetchMock = vi
    .fn()
    .mockImplementation(async () => new Response(text, { status, statusText: 'Status text' }))
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

/** The one request the node sent: its address, method, headers and parsed body. */
export function sent(fetchMock: ReturnType<typeof mockFetch>) {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
  return {
    url,
    method: init.method,
    redirect: init.redirect,
    headers: init.headers as Record<string, string>,
    body: init.body === undefined ? undefined : (JSON.parse(String(init.body)) as unknown),
  }
}
