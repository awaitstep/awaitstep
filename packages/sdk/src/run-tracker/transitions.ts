// The moves a run's state makes, shared by what brings them about: the journal's events, the platform's
// answers and the app's acks.
import { FINAL, type ErrorInfo, type RunStatus } from './wire.js'
import { closedInline, inlineRuns } from './inline-runs.js'
import {
  REVIVE_SLACK_MS,
  type RunState,
  type StepRow,
  type TrackerStore,
  type TrackerConfig,
} from './tracker-state.js'

export function jittered(ms: number, cfg: TrackerConfig, rand: () => number): number {
  return Math.round(ms * (1 + rand() * cfg.jitter))
}

/** Asks for a send no later than `at` (never before the back-off allows). */
export function sendBy(run: RunState, at: number): void {
  const t = Math.max(at, run.sendAfter)
  run.nextSendAt = run.nextSendAt === null ? t : Math.min(run.nextSendAt, t)
}

export function sendPaced(
  run: RunState,
  now: number,
  cfg: TrackerConfig,
  rand: () => number,
): void {
  // A send already asked for keeps its time. Rolled again for every event, the time would creep sooner, and
  // the tracker would set its alarm again for each sooner one: a row written, on Cloudflare, each time.
  if (run.nextSendAt !== null) return
  sendBy(run, Math.max(now, run.lastSentAt + jittered(cfg.paceMs, cfg, rand)))
}

export function setStatus(run: RunState, status: RunStatus, at: number): boolean {
  if (run.status === status) return false
  run.status = status
  run.statusAt = Math.max(run.statusAt, at)
  run.runRev = ++run.rev
  return true
}

/** Steps that ended with the very error a held end carried were stopped by the platform, not failed: reopen them. */
export function reopenStepsOf(run: RunState, store: TrackerStore): void {
  const error = run.heldEnd?.error
  if (!error) return
  for (const s of store.stepsWithError(JSON.stringify(error))) {
    if (s.kind === 'inline') {
      // Its first end and how often it ran are its own; only how it is doing now is taken back.
      store.saveStep({ ...s, status: 'running', error: null, rev: ++run.rev })
      continue
    }
    // Its attempts start over: the platform may count them from 1 again when the run goes on.
    const status = s.kind === 'do' || s.kind === 'block' ? 'running' : 'waiting'
    store.saveStep({ ...s, status, attempt: 0, ended_at: null, error: null, rev: ++run.rev })
  }
}

export function dropHeldEnd(run: RunState, store: TrackerStore): void {
  reopenStepsOf(run, store)
  run.heldEnd = null
  run.confirmAt = null
}

export function missingSteps(run: RunState, store: TrackerStore): string[] {
  return (run.stepKeys ?? []).filter((k) => !store.step(k))
}

export function finish(
  run: RunState,
  store: TrackerStore,
  end: {
    status: 'complete' | 'errored' | 'terminated'
    by: 'workflow' | 'platform'
    at: number
    output?: string | null
    error?: ErrorInfo
    stepKeys?: string[]
  },
  now: number,
  cfg: TrackerConfig,
): void {
  run.status = end.status
  run.statusAt = now
  run.endedBy = end.by
  run.endedAt = end.at
  run.output = end.output ?? null
  run.error = end.error ?? null
  run.stepKeys = end.stepKeys ?? run.stepKeys
  run.heldEnd = null
  run.confirmAt = null
  run.expectBy = null
  run.nextCheckAt = null
  run.runRev = ++run.rev
  if (end.by === 'workflow' && end.status !== 'terminated')
    closeInline(run, store, end.status, end.at, end.error)
  // A step with no end reads differently once its run is over (`unknown`): it is sent again with the end.
  const open = store.openSteps()
  for (const s of open) store.saveStep({ ...s, rev: ++run.rev })
  // Steps still open or not seen at all may yet land: give them a moment before the end is sent.
  const unsettled = open.length > 0 || missingSteps(run, store).length > 0
  run.nextSendAt = Math.max(now + (unsettled ? cfg.settleMs : 0), run.sendAfter)
}

/**
 * An inline node run by `flow.inline` reports its end, or its failure, itself. One written between two marks (code
 * that returns the run's value or jumps in a loop) reports its end only by reaching it, so one that is open when
 * the run's own code says the run is over never will. In a run that completed it ended. In one that failed it is where the code stopped,
 * provided nothing else of the run was said after it began: with a step heard from since, the node was left
 * without reaching its end (a `continue`, a `return`) or its end was lost, and how it came out is not known.
 * "After" is by the code's own clock, not by what reached the tracker last: two calls made in the same
 * instant can land in either order.
 */
function closeInline(
  run: RunState,
  store: TrackerStore,
  status: 'complete' | 'errored',
  at: number,
  error: ErrorInfo | undefined,
): void {
  if (status === 'complete') {
    // A block reports its end by reaching it too: in a run that completed, one still open ended with it.
    for (const s of store.openSteps().filter((row) => row.kind === 'block'))
      store.saveStep({ ...s, status, error: null, ended_at: s.ended_at ?? at, rev: ++run.rev })
  }
  const open = store.openSteps().filter((s) => s.kind === 'inline')
  if (!open.length) return
  if (status === 'complete') {
    for (const s of open)
      store.saveStep({ ...closedInline(s, at, { status, error: null }), rev: ++run.rev })
    return
  }
  const last = open.reduce((a, b) => (beganLater(b, a) ? b : a))
  const began = lastBegan(last)
  if (run.lastEventAt > began) return
  const failure = JSON.stringify(error ?? { name: 'Error', message: '' })
  // In the same instant as a step that ended with this very error: the failure is that step's.
  const theirs = (s: StepRow) =>
    s.key !== last.key && s.kind !== 'inline' && s.kind !== 'block' && (s.ended_at ?? 0) >= began
  if (store.stepsWithError(failure).some(theirs)) return
  store.saveStep({ ...closedInline(last, at, { status, error: failure }), rev: ++run.rev })
}

/** When an inline node last began, by its marks' clock. */
const lastBegan = (s: StepRow) => inlineRuns(s).lastStart ?? s.started_at ?? 0
const beganLater = (a: StepRow, b: StepRow) =>
  lastBegan(a) > lastBegan(b) || (lastBegan(a) === lastBegan(b) && a.rev > b.rev)

/**
 * An inline row as a mark has just left it, in a run whose own code has already said it completed: what is
 * open then ended, as it would have had the mark landed before the run's end.
 */
export function lateInline(run: RunState, row: StepRow): StepRow {
  const over = run.status === 'complete' && run.endedBy === 'workflow' && run.endedAt !== null
  if (!over || row.kind !== 'inline' || row.status !== 'running') return row
  return closedInline(row, run.endedAt!, { status: 'complete', error: null })
}

/**
 * A run we had as over is going again (restarted): it is open, from here. `at`: when it was, where the run's
 * own first line told of it, so that what the same line's batch says next is not older than the status.
 */
export function reopenRun(
  run: RunState,
  status: RunStatus,
  now: number,
  cfg: TrackerConfig,
  at: number = now,
): void {
  run.restartedAt = Math.max(run.restartedAt, run.endedAt ?? 0)
  run.firstStep = null
  run.revive = 0
  Object.assign(run, { endedBy: null, endedAt: null, output: null, error: null, stepKeys: null })
  run.history = null
  // A pause of the life before says nothing about this one's waits.
  run.pausedAt = 0
  run.resumedAt = 0
  run.status = status
  run.statusAt = at
  run.runRev = ++run.rev
  run.expiresAt = now + cfg.maxAgeMs
}

/**
 * The run's code has started from the top, at `at`. That is how a run goes on after a pause, so a pause the
 * tracker has it in is over, and an errored end it holds from before then was the platform stopping the run
 * for a while: a pause all the same, from that end to now, whether or not the platform was ever asked. Only
 * a new run of the code says so. A step's event newer than a held end may be a branch still running beside
 * the one that failed, and one newer than a pause may be the step the pause waited for.
 */
export function codeStarted(run: RunState, store: TrackerStore, at: number): void {
  run.codeStartedAt = Math.max(run.codeStartedAt, at)
  noteResumed(run, at)
  if (run.heldEnd && !FINAL.has(run.status) && at > run.heldEnd.at) {
    run.pausedAt = run.heldEnd.at
    run.resumedAt = at
    dropHeldEnd(run, store)
  }
}

/** The run was going again at `at`, by its own word or the platform's: a pause it is in is over from then. */
export function noteResumed(run: RunState, at: number): void {
  if (run.pausedAt === 0 || at <= run.pausedAt) return
  // Still paused as far as the tracker knew; or the platform said it was going a moment after it already was.
  if (run.resumedAt <= run.pausedAt || at < run.resumedAt) run.resumedAt = at
}

/** The run is paused, as far as the tracker knows. */
export const inPause = (run: RunState) => run.pausedAt > run.resumedAt

/**
 * The pause the run came out of before `at`: when it began and how long it was. A platform stops a wait's
 * clock for a pause (Cloudflare does for a sleep), so a wait the run was paused in ends that much later.
 */
export function pauseBefore(run: RunState, at: number): { at: number; ms: number } | undefined {
  const { pausedAt, resumedAt } = run
  if (pausedAt === 0 || resumedAt <= pausedAt || at <= pausedAt) return undefined
  return { at: pausedAt, ms: resumedAt - pausedAt }
}

export const lastHeardAt = (s: StepRow) => Math.max(s.started_at ?? 0, s.ended_at ?? 0)

/** The run moved: where it is, and when it should next be heard from. */
export function progress(
  run: RunState,
  at: number,
  expectBy: number,
  status: 'queued' | 'running' | 'waiting',
  now: number,
  cfg: TrackerConfig,
): void {
  const startedAt = run.startedAt === 0 ? at : Math.min(run.startedAt, at)
  if (startedAt !== run.startedAt) {
    run.startedAt = startedAt
    run.runRev = ++run.rev
  }
  if (FINAL.has(run.status)) {
    // A run that is over does not reopen on an event; the platform is asked whether it is running again.
    if (run.endedAt !== null && at > run.endedAt + REVIVE_SLACK_MS) run.nextCheckAt = now
    return
  }
  if (at < run.lastEventAt) return
  run.lastEventAt = at
  // A paused run is going again when its code starts again or the platform says so, not when a step the
  // pause waited for reports its end.
  if (at >= run.statusAt && !(run.status === 'paused' && inPause(run))) setStatus(run, status, at)
  run.expectBy = expectBy
  run.checks = 0
  run.probeFailures = 0
  run.nextCheckAt = Math.min(expectBy, now + cfg.maxCheckEveryMs)
  run.expiresAt = Math.max(run.expiresAt, Math.max(now, expectBy) + cfg.maxAgeMs)
}
