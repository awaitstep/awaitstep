import { readSseStream } from './sse-stream'

export interface FollowRunStreamOptions {
  /** Opens the run's event stream. */
  open(signal: AbortSignal): Promise<Response>
  /** Called for each event that means the run or a step changed. */
  onChange(): void
  /** Told when a stream has sent its first event, and when it has ended. */
  onLive?(live: boolean): void
  /** Resolves when the page is in view; a stream is reopened only then. */
  whenVisible(signal: AbortSignal): Promise<void>
  signal: AbortSignal
}

const CHANGE_EVENTS = new Set(['run', 'step', 'done'])

/**
 * The server writes to a quiet stream every 10s. One that has been silent this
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
    let live = false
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
          // Live from what it says, not from being open or kept alive: a proxy, or a read that
          // never ends, may hold the rest back.
          if (!live) options.onLive?.(true)
          live = true
          if (event.event && CHANGE_EVENTS.has(event.event)) options.onChange()
          if (event.event === 'timeout') timedOut = true
        },
        opened.signal,
        () => listen(STREAM_SILENT_MS),
      )
    } finally {
      clearTimeout(silent)
      signal.removeEventListener('abort', leave)
      if (live) options.onLive?.(false)
    }
    if (!timedOut) return
    await pause(openedAt + MIN_REOPEN_MS - Date.now(), signal)
    await options.whenVisible(signal)
  }
}

/** Without a live stream, an active run and its steps are read this often. */
export const RUN_POLL_MS = 5_000
/** With one, the run's record is still read this often: a refresh may have failed. */
export const RUN_SAFETY_MS = 30_000

/** How often a run's record is polled: not at all once it has ended, seldom while its stream is live. */
export function recordPollInterval(active: boolean, streaming: boolean): number | false {
  if (!active) return false
  return streaming ? RUN_SAFETY_MS : RUN_POLL_MS
}

/**
 * How often a run's steps are polled: not at all once it has ended, nor while
 * its stream is live. Where steps are read from the provider each time, a poll
 * beside it would cost a provider read every beat.
 */
export function stepsPollInterval(active: boolean, streaming: boolean): number | false {
  return active && !streaming ? RUN_POLL_MS : false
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
