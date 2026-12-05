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
import type { RunState, StepRow, TrackerStore, TrackerConfig } from './tracker-state.js'
import { jittered, missingSteps, sendBy, sendPaced } from './transitions.js'

function delivered(s: StepRow, runOver: boolean): DeliveredStep {
  return {
    key: s.key,
    name: s.name,
    kind: s.kind,
    index: s.idx,
    // A step with no end in a run that is over: its end never reached the tracker.
    status: runOver && s.ended_at === null ? 'unknown' : s.status,
    attempt: s.attempt,
    output: s.output,
    error: s.error ? (JSON.parse(s.error) as ErrorInfo) : null,
    startedAt: s.started_at,
    endedAt: s.ended_at,
    waitUntil: s.wait_until,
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

/** A send that failed: `retryAfterMs` when the app said when (429), `refused` when it won't take it (401, 400). */
export function applySendFailure(
  run: RunState,
  failure: { retryAfterMs?: number; refused?: boolean },
  now: number,
  cfg: TrackerConfig,
  rand: () => number = Math.random,
): void {
  run.sendFailures++
  const backoff = Math.min(cfg.sendDelayMs * 2 ** (run.sendFailures - 1), cfg.maxSendDelayMs)
  let wait: number
  if (failure.refused) wait = jittered(cfg.maxSendDelayMs, cfg, rand)
  else if (isWait(failure.retryAfterMs)) {
    // Everyone the app turned away was told the same wait. Coming back together they are turned away again,
    // so each picks its own moment in a window that doubles with every refusal.
    const spread = 2 ** Math.min(run.sendFailures, 12) - 1
    // Whoever answers does not get to park the run's deliveries for longer than our own longest wait.
    wait = Math.min(failure.retryAfterMs * (1 + rand() * spread), cfg.maxSendDelayMs)
  } else wait = backoff * (1 + rand())
  run.sendAfter = now + Math.round(wait)
  run.nextSendAt = run.sendAfter
}
