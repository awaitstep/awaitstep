import type { SseEvent } from './parse-sse'
import { readSseStream } from './sse-stream'

/** Whether a run's stream is sending it. */
export type StreamMode = 'data' | 'off'

export interface FollowRunStreamOptions {
  /** Opens the run's event stream. */
  open(signal: AbortSignal): Promise<Response>
  /** Called for each event, in order; `fail` gives the stream up for polling. */
  onEvent(event: SseEvent, fail: () => void): void
  /** Told what a stream sends once it has sent some, and when it has ended. */
  onMode?(mode: StreamMode): void
  /** Resolves when the page is in view; a stream is reopened only then. */
  whenVisible(signal: AbortSignal): Promise<void>
  signal: AbortSignal
}

const MODE_OF: Record<string, StreamMode | undefined> = {
  record: 'data',
  steps: 'data',
  reload: 'data',
}

/** The server sends no part over a quarter of this. */
export const MAX_EVENT_CHARS = 1024 * 1024

/**
 * The server writes to a quiet stream every 5s. One that has been silent this
 * long has stalled without closing, and is given up.
 */
export const STREAM_SILENT_MS = 30_000
/** A timer this late means the page was suspended, not that the stream was silent. */
export const SUSPENDED_MS = 5_000

/** A stream is not opened again sooner than this after the last open, whatever the server sends. */
export const MIN_REOPEN_MS = 5_000

/**
 * Reads a run's event stream until the run is done, the stream fails, or the
 * signal aborts. The server ends a stream with `timeout` after a while; the
 * stream is then opened again, once the page is in view, so a run watched for
 * longer keeps updating and a tab left in the background holds nothing open.
 * Anything else that ends the stream, a stall included, leaves the page to its
 * polling.
 */
export async function followRunStream(options: FollowRunStreamOptions): Promise<void> {
  const { signal } = options
  while (!signal.aborted) {
    const openedAt = Date.now()
    // Its own signal: a stalled read ends only when its request is aborted.
    const opened = new AbortController()
    const leave = () => opened.abort()
    signal.addEventListener('abort', leave, { once: true })
    let silent: ReturnType<typeof setTimeout> | undefined
    let mode: StreamMode = 'off'
    const listen = (ms: number) => {
      const due = Date.now() + ms
      clearTimeout(silent)
      silent = setTimeout(() => {
        // Late: the page itself was suspended, and what arrived meanwhile may still be unread.
        if (Date.now() - due >= SUSPENDED_MS) listen(SUSPENDED_MS)
        else leave()
      }, ms)
    }
    let timedOut = false
    try {
      listen(STREAM_SILENT_MS)
      const response = await options.open(opened.signal)
      if (!response.ok) return
      await readSseStream(
        response,
        (event) => {
          // Live from what it sends, not from being open or kept alive: a proxy, or a read that
          // never ends, may hold the rest back.
          const sends = MODE_OF[event.event ?? ''] ?? mode
          if (sends !== mode) options.onMode?.((mode = sends))
          options.onEvent(event, leave)
          if (event.event === 'timeout') timedOut = true
        },
        opened.signal,
        () => listen(STREAM_SILENT_MS),
        MAX_EVENT_CHARS,
      )
    } finally {
      clearTimeout(silent)
      signal.removeEventListener('abort', leave)
      if (mode !== 'off') options.onMode?.('off')
    }
    if (!timedOut) return
    await pause(openedAt + MIN_REOPEN_MS - Date.now(), signal)
    await options.whenVisible(signal)
  }
}

/** Without a live stream, an active run and its steps are read this often. */
export const RUN_POLL_MS = 5_000

/** How often a run's record is polled: not once it has ended, nor while its stream carries it. */
export function recordPollInterval(active: boolean, mode: StreamMode): number | false {
  return active && mode === 'off' ? RUN_POLL_MS : false
}

/** An ended run whose last steps could not be read yet is asked about again this often… */
export const UNSETTLED_POLL_MS = 10_000
/** …for this long after it ended. */
export const UNSETTLED_FOR_MS = 5 * 60_000

export interface StepsPoll {
  /** When the run ended; null while it can still change. */
  endedAt: string | null
  mode: StreamMode
  /** The steps held are not the run's last. */
  unsettled: boolean
}

/**
 * How often a run's steps are polled: not while its stream is live, nor once
 * it has ended and they are its last. Where steps are read from the provider
 * each time, a poll beside the stream would cost a provider read every beat.
 */
export function stepsPollInterval(poll: StepsPoll, now: number = Date.now()): number | false {
  if (poll.endedAt === null) return poll.mode === 'off' ? RUN_POLL_MS : false
  const recent = now - Date.parse(poll.endedAt) < UNSETTLED_FOR_MS
  return poll.unsettled && recent ? UNSETTLED_POLL_MS : false
}

function pause(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
  })
}
