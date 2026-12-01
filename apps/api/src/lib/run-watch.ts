import type { RunChange } from '@awaitstep/codegen'
import { pause } from './pause.js'

/** With a watcher, reads are at least this far apart however many events arrive. */
export const WATCH_MIN_GAP_MS = 1_000
/** With a watcher, the run is still read this often, in case the socket went quiet without closing. */
export const WATCH_SAFETY_MS = 30_000

export type RunWatch = (signal: AbortSignal) => AsyncIterable<RunChange>

export type WatchOutcome =
  { over: true; timedOut: boolean } | { over: false; reason: string; error?: unknown }

/**
 * Reads a run each time its watcher says it changed, and every WATCH_SAFETY_MS
 * regardless. Answers why, when the watcher can no longer be relied on.
 */
export async function followWatch(
  watch: RunWatch,
  stream: {
    signal: AbortSignal
    deadline: number
    readOnce(): Promise<{ over: boolean; changed: boolean }>
  },
): Promise<WatchOutcome> {
  const { signal, deadline } = stream
  const watching = new AbortController()
  const stopWatching = () => watching.abort()
  signal.addEventListener('abort', stopWatching, { once: true })

  let pending = false
  let ended = false
  let closed: string | null = null
  let failure: unknown
  let wake: (() => void) | null = null
  const notify = () => {
    wake?.()
    wake = null
  }
  void (async () => {
    try {
      for await (const change of watch(watching.signal)) {
        pending = true
        if (change.ended) ended = true
        notify()
      }
      closed = 'the provider closed the connection'
    } catch (err) {
      closed = 'the watch failed'
      failure = err
    }
    notify()
  })()

  try {
    let lastRead = Date.now()
    // An event said the run changed and the read showed nothing new: the
    // provider's read side may be a moment behind, so one more read is owed.
    let owed = false
    // Opening replays the run's history, which the first read already showed:
    // the read it causes covers the moment between that read and the open,
    // and owes nothing when it shows nothing new.
    let replayed = false
    for (;;) {
      if (!pending && !closed) {
        const next = lastRead + (owed ? WATCH_MIN_GAP_MS : WATCH_SAFETY_MS)
        await pause(Math.min(next, deadline) - Date.now(), signal, (resolve) => {
          wake = resolve
        })
      }
      if (signal.aborted) return { over: true, timedOut: false }
      if (Date.now() >= deadline) return { over: true, timedOut: true }
      if (closed && !pending) {
        return { over: false, reason: closed, ...(failure !== undefined && { error: failure }) }
      }

      const fromEvent = pending
      if (fromEvent) {
        await pause(lastRead + WATCH_MIN_GAP_MS - Date.now(), signal)
        if (signal.aborted) return { over: true, timedOut: false }
      }
      const wasEnded = ended
      pending = false
      const read = await stream.readOnce()
      lastRead = Date.now()
      if (read.over) return { over: true, timedOut: false }
      if (wasEnded) {
        // The provider's read side may be a moment behind its events: once more before polling.
        await pause(WATCH_MIN_GAP_MS, signal)
        if (signal.aborted || (await stream.readOnce()).over) return { over: true, timedOut: false }
        return { over: false, reason: 'the run ended but still reads as going' }
      }
      owed = fromEvent && !read.changed && replayed
      if (fromEvent) replayed = true
    }
  } finally {
    signal.removeEventListener('abort', stopWatching)
    watching.abort()
  }
}
