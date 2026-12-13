// What the tracker sends the app, and what the app's answer changes.
import {
  FINAL,
  MAX_STEPS,
  safeText,
  whole,
  type DeliveredStep,
  type ErrorInfo,
  type RunDelivery,
} from './wire.js'
import { isOpen, type RunState, type StepRow, type TrackerStore, type TrackerConfig } from './tracker-state.js' // prettier-ignore
import { parseAttempts } from './attempts.js'
import { missingSteps, sendBy, sendPaced } from './transitions.js'

function delivered(s: StepRow, runOver: boolean): DeliveredStep {
  return {
    key: s.key,
    name: s.name,
    kind: s.kind,
    index: s.idx,
    // A step with no end in a run that is over: its end never reached the tracker.
    status: runOver && isOpen(s) ? 'unknown' : s.status,
    attempt: s.attempt,
    output: s.output,
    error: s.error ? (JSON.parse(s.error) as ErrorInfo) : null,
    startedAt: s.started_at,
    endedAt: s.ended_at,
    waitUntil: s.wait_until,
    // An inline node's are the tracker's own count of the times it ran, not tries of a step; a block has none.
    attempts: s.kind === 'inline' || s.kind === 'block' ? [] : parseAttempts(s.attempts),
    rev: s.rev,
  }
}

const encoder = new TextEncoder()
/** Bytes of the JSON that is sent: what a queue's or a proxy's limit counts. */
const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length

/** `text` cut until its JSON form fits `room` bytes. */
function cut(text: string | null, room: number): string | null {
  let out = text
  while (out && jsonBytes(out) > room)
    out = out.slice(0, Math.floor(out.length * Math.min(0.9, room / jsonBytes(out))))
  // A cut can halve a character pair. Whole again, it is no longer than it was.
  return out && safeText(out)
}

/**
 * The run and the steps changed since the last ack, as many as fit. Sizes are of the JSON that is sent, so a
 * delivery never passes `maxDeliveryBytes` (a queue message has a hard limit; a proxy in front of the app may too).
 */
export function buildDelivery(run: RunState, store: TrackerStore, cfg: TrackerConfig): RunDelivery {
  const over = FINAL.has(run.status)
  const max = cfg.maxDeliveryBytes
  // The run's own output and error travel once: the app applies them by `runRev` and has them after its ack.
  const carried = run.ackedRunRev === run.runRev
  const d: RunDelivery = {
    workflow: run.workflow,
    runId: run.runId,
    tenant: run.tenant,
    deploy: run.deploy,
    generation: run.generation,
    instanceAt: run.instanceAt,
    rev: run.ackedRev,
    runRev: run.runRev,
    status: run.status,
    statusAt: run.statusAt,
    endedBy: run.endedBy,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    output: carried ? null : run.output,
    error: carried ? null : run.error,
    checkedAt: Math.max(run.checkedAt, run.lastEventAt),
    steps: [],
    stepCount: run.stepCount,
    more: false,
    missingSteps: [],
  }
  let bytes = jsonBytes(d) + 64
  if (bytes > max) {
    // The run's own fields alone are too much for one delivery (an output that doubles in JSON): cut to fit.
    d.output = cut(d.output, Math.max(0, max - (bytes - jsonBytes(d.output))))
    bytes = jsonBytes(d) + 64
  }
  const heavy = d.output !== null || d.error !== null
  for (const row of store.changedSince(run.ackedRev)) {
    let step = delivered(row, over)
    let size = jsonBytes(step) + 1
    if (bytes + size > max) {
      if (d.steps.length || heavy) {
        // No room left beside what is already in. The rest follows; after the ack the run's fields are not resent.
        d.more = true
        break
      }
      // A single step too large for any delivery: its output is cut to what fits.
      step = { ...step, output: cut(step.output, Math.max(0, max - bytes - (size - jsonBytes(step.output)))) } // prettier-ignore
      size = jsonBytes(step) + 1
      // Still too large with no output at all: its tries are what is left to give up.
      if (bytes + size > max) {
        step = { ...step, attempts: [] }
        size = jsonBytes(step) + 1
      }
    }
    bytes += size
    d.steps.push(step)
    d.rev = row.rev
  }
  if (!d.more) {
    d.rev = run.rev
    if (over) {
      // As many of the missing as fit; a run short of thousands of steps is not listed in full.
      for (const key of missingSteps(run, store)) {
        const size = jsonBytes(key) + 1
        if (bytes + size > max || d.missingSteps.length >= MAX_STEPS) break
        bytes += size
        d.missingSteps.push(key)
      }
    }
  }
  return d
}

/** The app has everything up to `rev`. */
export function applyAck(
  run: RunState,
  store: TrackerStore,
  rev: number,
  /** The delivery the ack answers: an ack never covers more than was sent. */
  sent: { rev: number; runRev: number },
  now: number,
  cfg: TrackerConfig,
  rand: () => number = Math.random,
): void {
  // The app's answer is a number or it is nothing: kept as it came, one that is no number left the run with
  // nothing more to send, for good.
  const acked = whole(rev) ?? 0
  run.ackedRev = Math.max(run.ackedRev, Math.min(acked, sent.rev))
  if (acked >= sent.rev) run.ackedRunRev = Math.max(run.ackedRunRev, sent.runRev)
  run.sendFailures = 0
  run.refusedSince = 0
  run.sendAfter = 0
  run.lastSentAt = now
  run.nextSendAt = null
  store.clearOutputs(run.ackedRev, cfg.clearOutputOver)
  const over = FINAL.has(run.status)
  if (run.rev > run.ackedRev) {
    // The rest of a delivery that didn't fit, or of a run that is over, goes at once.
    if (over || run.ackedRev < run.runRev) sendBy(run, now)
    else sendPaced(run, now, cfg, rand)
  } else if (over) {
    run.expiresAt = now + cfg.ttlMs
  }
}

/** A wait the app named that can be kept to: a header that is no number of seconds is no wait at all. */
const isWait = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0

/**
 * The gap after the nth failed send in a row. Short for the first `outageSendTries`: on a real account an app
 * down for 20 minutes was heard by a waiting run 9 minutes after it was back, when the gap only doubled.
 */
function failureGap(n: number, cfg: TrackerConfig): number {
  const short = Math.min(cfg.outageSendDelayMs, cfg.maxSendDelayMs)
  if (n <= cfg.outageSendTries) return Math.min(cfg.sendDelayMs * 2 ** (n - 1), short)
  return Math.min(short * 2 ** (n - cfg.outageSendTries), cfg.maxSendDelayMs)
}

/**
 * A send that failed: `retryAfterMs` when the app said when (429), `refused` when it did not take it (401, 400).
 *
 * A run refused for `maxRefusedMs` with nothing taken in between is given up: it expires now, and its tracker
 * deletes itself at its next turn. Only a refusal counts towards that. An app that does not answer at all
 * may be down, and is tried for as long as the run is kept.
 */
export function applySendFailure(
  run: RunState,
  failure: { retryAfterMs?: number; refused?: boolean },
  now: number,
  cfg: TrackerConfig,
  rand: () => number = Math.random,
): void {
  run.sendFailures++
  const backoff = failureGap(run.sendFailures, cfg)
  let wait: number
  // Refused: tried again as after any failure, but never sooner than an idle tracker takes to be put away.
  // A refusal is not always for good: a tracker that stayed busy across a redeploy still holds the token of
  // the deploy before, which the app takes no more, and once it has been idle a while the platform starts
  // it again with the live deploy's (seen on a real account). One that waited an hour after a refusal left
  // the app without the run's end for that long.
  if (failure.refused) {
    if (!run.refusedSince) run.refusedSince = now
    if (now - run.refusedSince >= cfg.maxRefusedMs) {
      run.expiresAt = now
      run.nextSendAt = null
      return
    }
    wait = Math.max(backoff, cfg.outageSendDelayMs) * (1 + rand())
  } else if (isWait(failure.retryAfterMs)) {
    // Everyone the app turned away was told the same wait. Coming back together they are turned away again,
    // so each picks its own moment in a window that doubles with every refusal.
    const spread = 2 ** Math.min(run.sendFailures, 12) - 1
    // Whoever answers does not get to park the run's deliveries for longer than our own longest wait.
    wait = Math.min(failure.retryAfterMs * (1 + rand() * spread), cfg.maxSendDelayMs)
  } else wait = backoff * (1 + rand())
  run.sendAfter = now + Math.round(wait)
  run.nextSendAt = run.sendAfter
}
