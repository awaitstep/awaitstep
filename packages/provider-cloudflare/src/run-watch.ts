import type { RunChange, SocketOpener, WatchSocket } from '@awaitstep/codegen'

const SUBSCRIBE_BASE = 'wss://api.cloudflare.com/client/v4'
const SAFE_PATH_SEGMENT = /^[a-zA-Z0-9_-]+$/

/** A socket that has not opened by then is given up on. */
export const WATCH_OPEN_TIMEOUT_MS = 5_000

/**
 * A message longer than this is not parsed: an event carries what a step
 * returned, and the watcher wants two short fields of it. It still counts as
 * a change.
 */
export const MAX_PARSED_EVENT_CHARS = 64 * 1024

/** The events after which an instance does nothing more. */
const ENDING_EVENTS = new Set(['workflow_completed', 'workflow_errored', 'workflow_terminated'])

export interface WatchInstanceInput {
  accountId: string
  apiToken: string
  workflowName: string
  instanceId: string
  signal: AbortSignal
  openSocket: SocketOpener
}

/** The address of an instance's event socket. Throws on a name that is not a safe path segment. */
export function subscribeUrl(accountId: string, workflowName: string, instanceId: string): string {
  for (const [name, value] of Object.entries({ accountId, workflowName, instanceId })) {
    if (!SAFE_PATH_SEGMENT.test(value)) {
      throw new Error(`Invalid ${name}: must be alphanumeric with hyphens/underscores only`)
    }
  }
  return `${SUBSCRIBE_BASE}/accounts/${accountId}/workflows/${workflowName}/instances/${instanceId}/subscribe`
}

/**
 * One socket message as a change, or null when it is not an instance event.
 * One too long to parse is a change with no number, never the end: the read
 * it causes says whether the run ended.
 */
export function runChangeOf(data: unknown): RunChange | null {
  if (typeof data !== 'string') return null
  if (data.length > MAX_PARSED_EVENT_CHARS) return { eventId: 0, ended: false }
  let message: unknown
  try {
    message = JSON.parse(data)
  } catch {
    return null
  }
  if (typeof message !== 'object' || message === null) return null
  const { eventId, type } = message as { eventId?: unknown; type?: unknown }
  if (typeof eventId !== 'number' || typeof type !== 'string') return null
  return { eventId, ended: ENDING_EVENTS.has(type) }
}

/**
 * Follows one Workflow instance over Cloudflare's subscribe socket (not in
 * their docs: a caller must be able to do without it). Yields a change per
 * event, the instance's history first. Ends after the event that ends the
 * instance, on abort, or when Cloudflare closes the socket; throws when the
 * socket is refused, does not open in time, or errors.
 */
export async function* watchInstance(input: WatchInstanceInput): AsyncGenerator<RunChange> {
  const { signal } = input
  const url = subscribeUrl(input.accountId, input.workflowName, input.instanceId)
  if (signal.aborted) return

  const socket = await openInTime(input.openSocket, url, input.apiToken, signal)
  if (!socket) return

  const queue: RunChange[] = []
  let closed = false
  let failed = false
  let wake: (() => void) | null = null
  const notify = () => {
    wake?.()
    wake = null
  }
  const stop = () => {
    closed = true
    notify()
  }

  socket.addEventListener('message', (event) => {
    const change = runChangeOf(event.data)
    if (!change) return
    queue.push(change)
    notify()
  })
  socket.addEventListener('close', stop)
  socket.addEventListener('error', () => {
    failed = true
    stop()
  })
  signal.addEventListener('abort', stop, { once: true })

  try {
    for (;;) {
      const change = queue.shift()
      if (change) {
        yield change
        if (change.ended) return
        continue
      }
      if (signal.aborted) return
      if (failed) throw new Error('The run event socket failed')
      if (closed) return
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    }
  } finally {
    signal.removeEventListener('abort', stop)
    closeQuietly(socket)
  }
}

/** Opens the socket, or null on abort. A socket that opens after it was given up on is closed. */
async function openInTime(
  openSocket: SocketOpener,
  url: string,
  apiToken: string,
  signal: AbortSignal,
): Promise<WatchSocket | null> {
  const opening = new AbortController()
  const abort = () => opening.abort()
  signal.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    opening.abort()
  }, WATCH_OPEN_TIMEOUT_MS)

  const opened = openSocket(url, {
    headers: { Authorization: `Bearer ${apiToken}` },
    signal: opening.signal,
  })
  const givenUp = new Promise<null>((resolve) => {
    opening.signal.addEventListener('abort', () => resolve(null), { once: true })
  })
  try {
    // An opener that rejects when its signal aborts must not be read as a refusal.
    const socket = await Promise.race([opened, givenUp]).catch((error: unknown) => {
      if (!opening.signal.aborted) throw error
      return null
    })
    if (socket) return socket
    // The opener may still deliver one; nothing will read it.
    opened.then(closeQuietly, () => {})
    if (timedOut) throw new Error('The run event socket did not open in time')
    return null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

function closeQuietly(socket: WatchSocket): void {
  try {
    socket.close(1000)
  } catch {
    // Already closed.
  }
}
