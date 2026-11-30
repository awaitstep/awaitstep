import type {
  RunChange,
  SocketOpener,
  WorkflowProvider,
  WorkflowRunDetail,
} from '@awaitstep/codegen'
import type { RunSyncTarget } from '@awaitstep/db'
import { diffRunDetail } from './run-events.js'
import { resolveProvider } from './provider-resolver.js'
import { runProviderConfig } from './run-sync.js'

/** Without a watcher, the run is read this often. */
export const STREAM_TICK_MS = 2_000
/** A stream ends with `timeout` after this long, so a forgotten tab holds nothing open. */
export const STREAM_MAX_MS = 10 * 60_000
/** With a watcher, reads are at least this far apart however many events arrive. */
export const WATCH_MIN_GAP_MS = 1_000
/** With a watcher, the run is still read this often, in case the socket went quiet without closing. */
export const WATCH_SAFETY_MS = 30_000

/**
 * How often a quiet stream is written to. A Worker learns that the viewer has
 * gone only when it writes: without this, a closed tab's run is read, and its
 * socket held, until STREAM_MAX_MS.
 */
export const STREAM_BEAT_MS = 10_000

const TERMINAL_RUN_STATUSES = new Set(['complete', 'errored', 'terminated'])

export type RunWatch = (signal: AbortSignal) => AsyncIterable<RunChange>

export interface RunStreamInput {
  /** Reads the run from its provider; null when there is nothing more to read. */
  read(): Promise<WorkflowRunDetail | null>
  /**
   * How to follow the run's changes as the provider pushes them, asked once,
   * after the first read. Absent or null, the run is polled.
   */
  watch?(): RunWatch | null
  send(event: string, data: unknown): Promise<unknown>
  /** Writes something the viewer ignores, every STREAM_BEAT_MS. */
  beat?(): Promise<unknown>
  /** Aborts when the viewer has gone. */
  signal: AbortSignal
  /** Told once, when a watched stream goes back to polling. */
  onFallback?(reason: string): void
}

/**
 * How one run's sync target is watched, or null when it can't be: no socket
 * opener in this runtime, no account, or a provider that doesn't push or
 * can't be resolved (the read that follows says why).
 */
export function runWatchFor(
  target: RunSyncTarget,
  openSocket: SocketOpener | undefined,
  provider?: WorkflowProvider,
): RunWatch | null {
  const { entry, connection } = target
  if (!openSocket || !connection || !entry.run.instanceId) return null
  let adapter: WorkflowProvider
  let credentials: Record<string, string>
  try {
    adapter = provider ?? resolveProvider(connection.provider)
    credentials = JSON.parse(connection.credentials) as Record<string, string>
  } catch {
    return null
  }
  if (!adapter.watchRun) return null
  const config = runProviderConfig(connection.provider, credentials, entry)
  const instanceId = entry.run.instanceId
  return (signal) => adapter.watchRun!(instanceId, config, { signal, openSocket })
}

/**
 * Sends a run's changes to one viewer until it ends, the viewer leaves, or
 * STREAM_MAX_MS passes: `run` for a status move, `step` per step that moved,
 * `done` at the end, `timeout` at the cap, `error` when a read fails.
 *
 * With a watcher the run is read when the provider says it changed (and every
 * WATCH_SAFETY_MS regardless); the watcher's events are a signal only, what is
 * sent always comes from a read. A watcher that fails, or closes before the
 * run has ended, leaves the stream polling every STREAM_TICK_MS, as it does
 * with no watcher at all.
 */
export async function streamRun(input: RunStreamInput): Promise<void> {
  const beating = input.beat
    ? setInterval(() => void input.beat!().catch(() => {}), STREAM_BEAT_MS)
    : undefined
  try {
    await followRun(input)
  } finally {
    clearInterval(beating)
  }
}

async function followRun(input: RunStreamInput): Promise<void> {
  const { signal, send } = input
  const deadline = Date.now() + STREAM_MAX_MS
  let previous: WorkflowRunDetail | null = null

  /** One read, sent as events. `over` when the stream has said its last word. */
  const readOnce = async (): Promise<{ over: boolean; changed: boolean }> => {
    let detail: WorkflowRunDetail | null
    try {
      detail = await input.read()
    } catch (err) {
      await send('error', { message: err instanceof Error ? err.message : String(err) })
      return { over: true, changed: false }
    }
    if (!detail) {
      // No connection to reach the provider through, or the provider no
      // longer has the run: nothing will ever change on this stream.
      await send('done', {})
      return { over: true, changed: false }
    }
    const events = diffRunDetail(previous, detail)
    for (const event of events) await send(event.event, event.data)
    previous = detail
    if (TERMINAL_RUN_STATUSES.has(detail.status)) {
      await send('done', {})
      return { over: true, changed: events.length > 0 }
    }
    return { over: false, changed: events.length > 0 }
  }

  if ((await readOnce()).over) return

  const watch = input.watch?.()
  if (watch) {
    const outcome = await followWatch(watch, { signal, deadline, readOnce })
    if (outcome.over) {
      if (outcome.timedOut && !signal.aborted) await send('timeout', {})
      return
    }
    input.onFallback?.(outcome.reason)
  }

  for (;;) {
    await pause(STREAM_TICK_MS, signal)
    if (signal.aborted) return
    if (Date.now() >= deadline) break
    if ((await readOnce()).over) return
  }
  await send('timeout', {})
}

type WatchOutcome = { over: true; timedOut: boolean } | { over: false; reason: string }

async function followWatch(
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
      closed = err instanceof Error ? err.message : String(err)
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
      if (closed && !pending) return { over: false, reason: closed }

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

/** Waits `ms`, less if `signal` aborts or the function handed to `onWake` is called. */
function pause(
  ms: number,
  signal: AbortSignal,
  onWake?: (wake: () => void) => void,
): Promise<void> {
  if (ms <= 0 || signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
    onWake?.(finish)
  })
}
