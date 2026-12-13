import {
  TERMINAL_RUN_STATUSES,
  type RunStateWithSteps,
  type RunStepShown,
  type RunStepsMark,
} from '@awaitstep/db'
import { diffRun, type RunSeen } from './run-events.js'
import { runDataSender } from './run-stream-data.js'
import { runRecordView, runStepsView } from './run-view.js'
import { streamGuard, type StreamGuard } from './stream-guard.js'
import { pause } from './pause.js'

/** The run is read this often. */
export const STREAM_TICK_MS = 2_000
/** A stream ends with `timeout` after this long, so a forgotten tab holds nothing open. */
export const STREAM_MAX_MS = 10 * 60_000
/**
 * How often a quiet stream is written to. A Worker learns that the viewer has
 * gone only when it writes: without this, a closed tab's run is read until
 * STREAM_MAX_MS.
 */
export const STREAM_BEAT_MS = 5_000
/**
 * A viewer who has not taken a beat for this long has stopped reading, and the
 * stream ends: sooner than STREAM_PLACE_MS, so it never runs uncounted.
 */
export const BEAT_LIMIT_MS = 15_000

/** A read that takes longer has failed: the stream ends, so the viewer can ask for itself. */
export const READ_LIMIT_MS = 30_000
/** A stream's last word waits this long for a viewer who has stopped reading. */
export const LAST_WORD_MS = 1_000
/** How long a read waits for the run's tracker to deliver what it was just asked for. */
export const NUDGE_LIMIT_MS = 1_500
/** A run that isn't going (paused, or not heard from) has its tracker asked only every so many reads. */
export const IDLE_NUDGE_EVERY = 5

/** What a viewer is told of a read that failed: never the error's own words. */
export const READ_FAILED = 'The run can’t be read right now.'
/** What a viewer who may no longer read the run is told. */
export const ACCESS_LOST = 'You no longer have access to this run.'

class ReadTooSlow extends Error {
  override name = 'ReadTooSlow'
}

const ENDED = new Set<string>(TERMINAL_RUN_STATUSES)
const GOING = new Set<string>(['queued', 'running', 'waiting'])

export interface RunStreamInput {
  /**
   * Reads the run as it is stored; null when it is gone. `seen` is what the read before answered (none
   * on the first): the steps come back null while nothing was delivered since.
   */
  read(seen?: RunStepsMark): Promise<RunStateWithSteps | null>
  /** Asks the run's own tracker to deliver now, so the next read has it. Never throws. */
  nudge?(): Promise<void>
  send(event: string, data: unknown): Promise<unknown>
  /** Writes something the viewer ignores, every STREAM_BEAT_MS. One that fails ends the stream. */
  beat?(): Promise<unknown>
  /** Aborts when the viewer has gone. */
  signal: AbortSignal
  /** Sends the run's record and steps themselves, not word that they moved. */
  data?: boolean
  /** Whether the viewer may still read the run; throws when that can't be told. */
  mayRead(): Promise<boolean>
  /** Told of a read that failed, for the log. */
  onError?(error: unknown): void
}

/**
 * Sends a run's changes to one viewer until it ends, the viewer leaves, or
 * STREAM_MAX_MS passes: `run` for a status move, `step` per step that moved,
 * `done` at the end, `timeout` at the cap, `error` when a read (or the check of access) fails. With
 * `data` it is `steps` and `record` in place of `run` and `step`, each when it
 * differs from the last one sent (`reload` in place of one too long to send).
 * Either way it is `ended` once the viewer may no longer read the run.
 *
 * Every event comes from a read of the database, every STREAM_TICK_MS: a run's record is what its own
 * tracker delivered. Before a read the tracker is asked to deliver now, so what a viewer sees is no
 * older than a read; with nobody watching it delivers at its own pace.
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
    ? runDataSender({ allow: async () => !given.up && guard.allow(), send })
    : null
  const gone = new Promise<'gone'>((resolve) => {
    if (signal.aborted) resolve('gone')
    signal.addEventListener('abort', () => resolve('gone'), { once: true })
  })
  const stopped = () => signal.aborted || given.up
  const deadline = Date.now() + STREAM_MAX_MS
  // The run as the read before left it: what the next is compared with, and asked against.
  let seen: RunSeen | null = null
  let stepsAt: RunStepsMark | undefined
  let reads = 0
  const over = { over: true }

  /** One read, sent as events. `over` when the stream has said its last word. */
  const readOnce = async (): Promise<{ over: boolean }> => {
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
    return over
  }

  /** Has the tracker deliver before the read: awaited briefly, and not at all on the first read. */
  const nudge = async (): Promise<void> => {
    if (!input.nudge) return
    const going = !seen || GOING.has(seen.status)
    if (!going && reads % IDLE_NUDGE_EVERY !== 0) return
    const asked = input.nudge().catch(() => {})
    if (!seen) return
    const enough = new AbortController()
    await Promise.race([asked, pause(NUDGE_LIMIT_MS, enough.signal), gone])
    enough.abort()
  }

  const readAndSend = async (): Promise<{ over: boolean }> => {
    let found: RunStateWithSteps | null
    try {
      await nudge()
      reads++
      if (stopped()) return over
      found = await input.read(stepsAt)
      if (stopped()) return over
      if (!found) {
        // Deleted while it was watched: nothing will ever change on this stream.
        await last('done', {})
        return over
      }
      const steps: RunStepShown[] = found.steps ?? seen?.steps ?? []
      const now: RunSeen = { status: found.record.status, steps }
      if (sendData) {
        await sendData({
          record: runRecordView(found.record),
          steps: found.steps && runStepsView({ data: found.steps }),
        })
      } else {
        for (const event of diffRun(seen, now)) {
          // Each, since sending one may have waited on the viewer.
          if (stopped() || !(await guard.allow())) return over
          await send(event.event, event.data)
        }
      }
      seen = now
      stepsAt = found.stepsAt
    } catch (err) {
      if (stopped()) return over
      input.onError?.(err)
      await last('error', { message: READ_FAILED })
      return over
    }
    if (stopped()) return over
    if (ENDED.has(found.record.status)) {
      await last('done', {})
      return over
    }
    return { over: false }
  }

  if ((await readOnce()).over) return
  for (;;) {
    await pause(STREAM_TICK_MS, signal)
    if (signal.aborted) return
    if (Date.now() >= deadline) break
    if ((await readOnce()).over) return
  }
  await last('timeout', {})
}
