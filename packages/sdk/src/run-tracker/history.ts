// Filling a run's gaps from the platform's own record of it, where the platform keeps one that can be read.
import { mergeAttempts, parseAttempts } from './attempts.js'
import { cleanRecordStep } from './clean-record.js'
import { FINAL, MAX_RUN_STEPS, whole, type ErrorInfo, type StepTry, type StepKind } from './wire.js'
import { sendDue } from './schedule.js'
import { REVIVE_SLACK_MS, type RunState, type TrackerStore } from './tracker-state.js'
import { missingSteps, sendBy } from './transitions.js'

/** A step as the platform's record has it. */
export interface PlatformStep {
  key: string
  name: string
  kind: StepKind
  idx: number
  status: 'running' | 'retrying' | 'waiting' | 'complete' | 'errored'
  attempt: number
  output: string | null
  error: ErrorInfo | null
  startedAt: number | null
  endedAt: number | null
  waitUntil: number | null
  /** The step's tries, where the platform's record has them. */
  attempts?: StepTry[]
}

export interface PlatformRecord {
  steps: PlatformStep[]
  /** When the platform says the run ended. */
  endedAt: number | null
}

/** A part of the platform's record: the events after `cursor` of the read before it. */
export interface HistorySlice {
  record: PlatformRecord
  /** The last event read. */
  cursor: number
  /** Nothing follows it. */
  done: boolean
}

/** Readings in a row that got nowhere before the record is given up on. */
const HISTORY_TRIES = 3

/**
 * Whether the platform's own record is worth reading: the run is over and the tracker does not have all of it
 * (the platform ended it, a step is still open, or one never reported), or a reading has begun and is not done.
 * An inline node or a block is no step to the platform, so one left open or never heard of is no reason to
 * read: the record has nothing of it.
 */
export function wantsHistory(run: RunState, store: TrackerStore): boolean {
  if (!FINAL.has(run.status)) return false
  if (run.history) return !run.history.done
  return (
    run.endedBy === 'platform' ||
    store.openSteps().some((s) => s.kind !== 'inline' && s.kind !== 'block') ||
    missingSteps(run, store).some((key) => !key.startsWith('inline:') && !key.startsWith('block:'))
  )
}

/**
 * Whether a part of the record is read now. The first part is read when the end is about to be sent, so most
 * ends go complete; the rest in between sends, so a long record does not hold the end back.
 */
export function historyDue(run: RunState, store: TrackerStore, now: number): boolean {
  if (!wantsHistory(run, store)) return false
  return run.history ? !sendDue(run, now) : sendDue(run, now)
}

/**
 * A reading about to be made, counted before it is: one that takes the object down with it (a record too big
 * for its memory) then still counts, and is not made for ever. False once it has been tried enough; the caller
 * saves either way.
 */
export function startHistory(run: RunState): boolean {
  const h = (run.history ??= { cursor: 0, done: false, failures: 0 })
  if (h.failures >= HISTORY_TRIES) {
    h.done = true
    return false
  }
  h.failures++
  return true
}

/** The tries the tracker has with those the platform's record adds, as the text that is kept. */
function triesOf(kept: string | null, read: StepTry[] | undefined): string | null {
  if (!read?.length) return kept
  return JSON.stringify(mergeAttempts(parseAttempts(kept), read))
}

/**
 * Fills the tracker's gaps from a part of the platform's record. It only adds: a step the run's own journal has
 * as over keeps what the journal said. `slice` is null where the platform keeps no record that can be read.
 */
export function applyHistory(
  run: RunState,
  store: TrackerStore,
  slice: HistorySlice | null,
  now: number,
): void {
  // Set going again while its record was being read: that was the record of an end that no longer stands.
  if (!FINAL.has(run.status)) return
  const h = (run.history ??= { cursor: 0, done: false, failures: 0 })
  if (!slice) {
    h.done = true
    return
  }
  const done = slice.done === true
  if (!(slice.cursor > h.cursor) && !done) {
    // Nothing new was read in the time allowed. Not forever: the end is right without it.
    if (h.failures >= HISTORY_TRIES) h.done = true
    return
  }
  h.failures = 0
  h.cursor = Math.max(h.cursor, whole(slice.cursor) ?? 0)
  h.done = done
  const before = run.rev
  const ended = run.endedAt ?? now
  const steps = Array.isArray(slice.record?.steps) ? slice.record.steps : []
  for (const given of steps) {
    const p = cleanRecordStep(given, now)
    if (!p) continue
    const stored = store.step(p.key)
    if (stored && stored.ended_at !== null) continue
    // Still open in the platform's record too: nothing to add to a step the tracker knows as well.
    if (stored && p.endedAt === null && p.attempt <= stored.attempt) continue
    const began = p.startedAt ?? p.endedAt ?? 0
    // The life before a restart is not this run. Nor is one after this end: a restart empties the platform's
    // record, so a reading that comes after it is of the next life, whose own first line is still on its way.
    if (run.restartedAt > 0 && began <= run.restartedAt) continue
    if (began > ended + REVIVE_SLACK_MS) continue
    if (!stored && run.stepCount >= MAX_RUN_STEPS) continue
    store.saveStep({
      key: p.key,
      name: p.name,
      kind: p.kind,
      idx: p.idx,
      status: p.status,
      attempt: Math.max(p.attempt, stored?.attempt ?? 0),
      output: p.output,
      // An error the journal, or a part read earlier, gave stays unless the step came good.
      error: p.error ? JSON.stringify(p.error) : p.status === 'complete' ? null : (stored?.error ?? null), // prettier-ignore
      started_at: stored?.started_at ?? p.startedAt,
      ended_at: p.endedAt,
      wait_until: stored?.wait_until ?? p.waitUntil,
      attempts: triesOf(stored?.attempts ?? null, p.attempts),
      paused_for: stored?.paused_for ?? 0,
      rev: ++run.rev,
    })
    if (!stored) run.stepCount++
  }
  // The tracker learned of the end by asking, some time after it: the platform knows when it was.
  const endedAt = whole(slice.record?.endedAt, now)
  if (run.endedBy === 'platform' && endedAt !== null && endedAt < ended) {
    run.endedAt = endedAt
    run.runRev = ++run.rev
  }
  if (run.rev > before && run.nextSendAt === null) sendBy(run, now)
}
