import type { SocketOpener, WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import { TERMINAL_RUN_STATUSES, type RunSyncTarget } from '@awaitstep/db'
import { diffRunDetail } from './run-events.js'
import { runDataSender } from './run-stream-data.js'
import type { RunView } from './run-view.js'
import { streamGuard, type StreamGuard } from './stream-guard.js'
import { resolveProvider } from './provider-resolver.js'
import { pause } from './pause.js'
import { followWatch, WATCH_MIN_GAP_MS, WATCH_SAFETY_MS, type RunWatch } from './run-watch.js'
import { runProviderConfig } from './run-sync.js'

/** Without a watcher, the run is read this often. */
export const STREAM_TICK_MS = 2_000
/** A stream ends with `timeout` after this long, so a forgotten tab holds nothing open. */
export const STREAM_MAX_MS = 10 * 60_000
/**
 * How often a quiet stream is written to. A Worker learns that the viewer has
 * gone only when it writes: without this, a closed tab's run is read, and its
 * socket held, until STREAM_MAX_MS.
 */
export const STREAM_BEAT_MS = 5_000
/**
 * A viewer who has not taken a beat for this long has stopped reading, and the
 * stream ends: sooner than STREAM_PLACE_MS, so it never runs uncounted.
 */
export const BEAT_LIMIT_MS = 15_000
/** A run that has ended before its steps say so is read again, this many times. */
export const BEHIND_RETRIES = 3

/** A read that takes longer has failed: the stream ends, so the viewer can ask for itself. */
export const READ_LIMIT_MS = 30_000
/** A stream's last word waits this long for a viewer who has stopped reading. */
export const LAST_WORD_MS = 1_000

/** What a viewer is told of a read that failed: never the error's own words. */
export const READ_FAILED = 'The run can’t be read right now.'
/** What a viewer who may no longer read the run is told. */
export const ACCESS_LOST = 'You no longer have access to this run.'

class ReadTooSlow extends Error {
  override name = 'ReadTooSlow'
}

/** A read of a run its provider doesn't have yet, and may have soon. */
export const NOT_YET = 'not-yet'

const ENDED = new Set<string>(TERMINAL_RUN_STATUSES)

export interface RunStreamInput {
  /** Reads the run from its provider; null when there is nothing more to read, NOT_YET when there may be. */
  read(): Promise<WorkflowRunDetail | typeof NOT_YET | null>
  /**
   * How to follow the run's changes as the provider pushes them, asked once,
   * after the first read the provider had the run for. Absent or null, the run is polled.
   */
  watch?(): RunWatch | null
  send(event: string, data: unknown): Promise<unknown>
  /** Writes something the viewer ignores, every STREAM_BEAT_MS. One that fails ends the stream. */
  beat?(): Promise<unknown>
  /** Aborts when the viewer has gone. */
  signal: AbortSignal
  /** Sends the run's record and steps themselves, not word that they moved. */
  data?: {
    /** The run as its page shows it, for what was just read of it; null when it is gone. */
    view(detail: WorkflowRunDetail | null): Promise<RunView | null>
  }
  /** Whether the viewer may still read the run; throws when that can't be told. */
  mayRead(): Promise<boolean>
  /** Told of a read that failed, for the log. */
  onError?(error: unknown): void
  /** Told once, when a watched stream goes back to polling. */
  onFallback?(reason: string, error?: unknown): void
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
 * `done` at the end, `timeout` at the cap, `error` when a read (or the check of access) fails. With
 * `data` it is `steps` and `record` in place of `run` and `step`, each when it
 * differs from the last one sent (`reload` in place of one too long to send).
 * Either way it is `ended` once the viewer may no longer read the run.
 *
 * With a watcher the run is read when the provider says it changed (and every
 * WATCH_SAFETY_MS regardless); the watcher's events are a signal only, what is
 * sent always comes from a read. A watcher that fails, or closes before the
 * run has ended, leaves the stream polling every STREAM_TICK_MS, as it does
 * with no watcher at all.
 */
export async function streamRun(input: RunStreamInput): Promise<void> {
  // One beat at a time: a viewer who has stopped reading gathers none.
  let beat: Promise<unknown> | null = null
  let beatAt = 0
  const left = new AbortController()
  const beating = input.beat
    ? setInterval(() => {
        if (beat) {
          if (Date.now() - beatAt >= BEAT_LIMIT_MS) left.abort()
          return
        }
        beatAt = Date.now()
        beat = input.beat!()
          .catch(() => left.abort())
          .finally(() => (beat = null))
      }, STREAM_BEAT_MS)
    : undefined
  const guard = streamGuard(input.mayRead, input.onError)
  // A stream has one last word: losing access while it is taken adds none.
  let said = false
  const last: LastWord = async (event, data) => {
    said = true
    await lastWord(input.send(event, data))
  }
  const stop = () => {
    guard.stop()
    clearInterval(beating)
  }
  try {
    const signal = AbortSignal.any([input.signal, guard.lost, left.signal])
    await followRun({ ...input, signal }, guard, last)
    if (guard.lost.aborted && !input.signal.aborted && !left.signal.aborted && !said) {
      stop()
      if (guard.refused) await last('ended', { message: ACCESS_LOST })
      else await last('error', { message: READ_FAILED })
    }
  } finally {
    stop()
  }
}

/** Waits for a last word to be taken, but not on a viewer who has stopped reading. */
async function lastWord(sent: Promise<unknown>): Promise<void> {
  const enough = new AbortController()
  await Promise.race([sent, pause(LAST_WORD_MS, enough.signal)])
  enough.abort()
}

type LastWord = (event: string, data: unknown) => Promise<void>

async function followRun(input: RunStreamInput, guard: StreamGuard, last: LastWord): Promise<void> {
  const { signal, send } = input
  // Set once a read took too long: what it answers later is not sent.
  const given = { up: false }
  const sendData = input.data
    ? runDataSender({
        view: input.data.view,
        allow: async () => !given.up && guard.allow(),
        send,
        everyMs: WATCH_SAFETY_MS,
      })
    : null
  const gone = new Promise<'gone'>((resolve) => {
    if (signal.aborted) resolve('gone')
    signal.addEventListener('abort', () => resolve('gone'), { once: true })
  })
  const stopped = () => signal.aborted || given.up
  const deadline = Date.now() + STREAM_MAX_MS
  let previous: WorkflowRunDetail | null = null
  let behindLeft = BEHIND_RETRIES

  /** One read, sent as events. `over` when the stream has said its last word. */
  const readOnce = async (): Promise<{ over: boolean; changed: boolean }> => {
    // A read that never answers holds up neither the viewer's leaving, their losing access, nor the page.
    const read = readAndSend()
    const enough = new AbortController()
    const late = pause(READ_LIMIT_MS, enough.signal).then(() => 'late' as const)
    const outcome = await Promise.race([read, gone, late])
    enough.abort()
    if (typeof outcome === 'object') return outcome
    read.catch(() => {})
    if (outcome === 'late') {
      given.up = true
      input.onError?.(new ReadTooSlow())
      await last('error', { message: READ_FAILED })
    }
    return { over: true, changed: false }
  }

  // Whether the provider has had the run: there is nothing to watch until it does.
  let known = false

  const readAndSend = async (): Promise<{ over: boolean; changed: boolean }> => {
    let detail: WorkflowRunDetail | null
    let sent: boolean | null
    let notYet: boolean
    try {
      const found = await input.read()
      if (stopped()) return { over: true, changed: false }
      notYet = found === NOT_YET
      detail = found === NOT_YET ? null : found
      sent = sendData ? await sendData(detail) : null
    } catch (err) {
      if (stopped()) return { over: true, changed: false }
      input.onError?.(err)
      await last('error', { message: READ_FAILED })
      return { over: true, changed: false }
    }
    if (stopped()) return { over: true, changed: false }
    if (notYet) return { over: false, changed: sent ?? false }
    if (!detail) {
      // No connection to reach the provider through, or the provider no
      // longer has the run: nothing will ever change on this stream.
      await last('done', {})
      return { over: true, changed: false }
    }
    known = true
    let changed = sent ?? false
    if (sent === null) {
      const events = diffRunDetail(previous, detail)
      for (const event of events) {
        // Each, since sending one may have waited on the viewer.
        if (stopped() || !(await guard.allow())) return { over: true, changed: false }
        await send(event.event, event.data)
      }
      previous = detail
      changed = events.length > 0
    }
    if (ENDED.has(detail.status)) {
      if (sendData && detail.stepsBehind && behindLeft > 0) {
        behindLeft--
        await pause(WATCH_MIN_GAP_MS, signal)
        if (stopped()) return { over: true, changed: false }
        return readAndSend()
      }
      await last('done', {})
      return { over: true, changed }
    }
    return { over: false, changed }
  }

  if ((await readOnce()).over) return
  while (!known) {
    await pause(STREAM_TICK_MS, signal)
    if (signal.aborted) return
    if (Date.now() >= deadline) return last('timeout', {})
    if ((await readOnce()).over) return
  }

  const watch = input.watch?.()
  if (watch) {
    const outcome = await followWatch(watch, { signal, deadline, readOnce })
    if (outcome.over) {
      if (outcome.timedOut && !signal.aborted) await last('timeout', {})
      return
    }
    input.onFallback?.(outcome.reason, outcome.error)
  }

  for (;;) {
    await pause(STREAM_TICK_MS, signal)
    if (signal.aborted) return
    if (Date.now() >= deadline) break
    if ((await readOnce()).over) return
  }
  await last('timeout', {})
}
