import { readSseStream } from './sse-stream'

export interface FollowRunStreamOptions {
  /** Opens the run's event stream. */
  open(signal: AbortSignal): Promise<Response>
  /** Called for each event that means the run or a step changed. */
  onChange(): void
  /** Told when a stream is open and being read, and when it no longer is. */
  onLive?(live: boolean): void
  /** Resolves when the page is in view; a stream is reopened only then. */
  whenVisible(signal: AbortSignal): Promise<void>
  signal: AbortSignal
}

const CHANGE_EVENTS = new Set(['run', 'step', 'done'])

/** A stream is not opened again sooner than this after the last open, whatever the server sends. */
export const MIN_REOPEN_MS = 5_000

/**
 * Reads a run's event stream until the run is done, the stream fails, or the
 * signal aborts. The server ends a stream with `timeout` after a while; the
 * stream is then opened again, once the page is in view, so a run watched for
 * longer keeps updating and a tab left in the background holds nothing open.
 * Anything else that ends the stream leaves the page to its polling.
 */
export async function followRunStream(options: FollowRunStreamOptions): Promise<void> {
  const { signal } = options
  while (!signal.aborted) {
    const openedAt = Date.now()
    const response = await options.open(signal)
    if (!response.ok) return
    let timedOut = false
    options.onLive?.(true)
    try {
      await readSseStream(
        response,
        (event) => {
          if (event.event && CHANGE_EVENTS.has(event.event)) options.onChange()
          if (event.event === 'timeout') timedOut = true
        },
        signal,
      )
    } finally {
      options.onLive?.(false)
    }
    if (!timedOut) return
    await pause(openedAt + MIN_REOPEN_MS - Date.now(), signal)
    await options.whenVisible(signal)
  }
}

/** Without a stream, an active run's steps are read this often. */
export const STEPS_POLL_MS = 5_000

/**
 * How often a run's steps are polled: not at all once it has ended, nor while
 * its stream is open (the stream says when they changed).
 */
export function stepsPollInterval(active: boolean, streaming: boolean): number | false {
  return active && !streaming ? STEPS_POLL_MS : false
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
