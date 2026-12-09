import { cleanError, cleanText } from './clean-event.js'
import { FINAL, type RunStatus } from './wire.js'
import type { PlatformAnswer, RunState, TrackerStore, TrackerConfig } from './tracker-state.js'
import {
  dropHeldEnd,
  finish,
  inPause,
  noteResumed,
  reopenRun,
  reopenStepsOf,
  sendBy,
  sendPaced,
  setStatus,
} from './transitions.js'

function backOff(run: RunState, now: number, cfg: TrackerConfig): void {
  run.checks++
  run.nextCheckAt = now + Math.min(cfg.checkBaseMs * 2 ** run.checks, cfg.maxCheckEveryMs)
}

const ENDS: ReadonlySet<string> = new Set(['complete', 'errored', 'terminated'])
const GOING: ReadonlySet<string> = new Set(['queued', 'running', 'waiting'])

/** An answer of no shape the tracker knows is no answer: a status it has no word for never reaches the app. */
function knownAnswer(a: PlatformAnswer): PlatformAnswer {
  const known =
    (a?.kind === 'ended' && ENDS.has(a.status)) ||
    (a?.kind === 'alive' && GOING.has(a.status)) ||
    a?.kind === 'paused' ||
    a?.kind === 'gone'
  return known ? a : { kind: 'unread' }
}

/** What the platform said about the run, when asked. */
export function applyProbe(
  run: RunState,
  store: TrackerStore,
  given: PlatformAnswer,
  now: number,
  cfg: TrackerConfig,
  rand: () => number = Math.random,
  /** When the platform was asked. The run may have ended while it answered. */
  askedAt: number = now,
): void {
  const probe = knownAnswer(given)
  const held = run.heldEnd
  const wasFinal = FINAL.has(run.status)
  // An answer from before the end we now hold says nothing about a run that has ended since.
  if (wasFinal && run.statusAt > askedAt && probe.kind !== 'ended') {
    run.nextCheckAt = null
    return
  }
  const reopen = (status: RunStatus) => reopenRun(run, status, now, cfg)
  // Asked ahead of the time set for confirming a held end (a flush: a page is open, or a button was pressed).
  // "Ended", "paused" and "gone" are answers at any time. "Still going" this early is the platform not having
  // recorded the end yet: it is not counted as a try, and the confirming keeps its own time.
  const early = !!held && run.confirmAt !== null && now < run.confirmAt
  /** A run we have as over, said to be going: believed only when said twice, a moment apart. */
  const stale = () => {
    if (!wasFinal) return false
    run.revive = run.revive + 1
    if (run.revive >= 2) {
      run.revive = 0
      return false
    }
    run.nextCheckAt = now + cfg.confirmDelayMs
    return true
  }

  switch (probe.kind) {
    case 'ended': {
      // The platform's words are kept by the same rule as the journal's.
      const output = cleanText(probe.output) ?? null
      const error = cleanError(probe.error)
      if (wasFinal) {
        run.nextCheckAt = null
        run.revive = 0
        return
      }
      if (held && probe.status === 'errored') {
        // The platform agrees it failed; the run's own account of the error is the fuller one.
        finish(
          run,
          store,
          { status: 'errored', by: 'workflow', at: held.at, error: held.error ?? error, stepKeys: held.stepKeys }, // prettier-ignore
          now,
          cfg,
        )
        return
      }
      const at = held?.at ?? now
      const stepKeys = held?.stepKeys
      if (held) reopenStepsOf(run, store)
      finish(
        run,
        store,
        { status: probe.status, by: 'platform', at, output, error, stepKeys }, // prettier-ignore
        now,
        cfg,
      )
      return
    }
    case 'paused': {
      if (stale()) return
      if (held) dropHeldEnd(run, store)
      if (wasFinal) reopen('paused')
      run.checkedAt = now
      run.probeFailures = 0
      // A run the platform still has is still watched, however long it stays paused.
      run.expiresAt = Math.max(run.expiresAt, now + cfg.maxAgeMs)
      const changed = setStatus(run, 'paused', now)
      // The run's own last word, where there was one, is when it was stopped; the asking came some time after.
      // A pause already known keeps its time: a step the pause waited for may have moved the status meanwhile.
      if (!inPause(run)) run.pausedAt = Math.max(held?.at ?? now, run.resumedAt + 1)
      const said = !changed && sayStillSo(run, now, cfg)
      if (changed || wasFinal) sendBy(run, now)
      else if (said) sendPaced(run, now, cfg, rand)
      backOff(run, now, cfg)
      return
    }
    case 'alive': {
      if (stale()) return
      if (early) {
        run.nextCheckAt = null
        return
      }
      if (held) {
        run.nextCheckAt = null
        held.tries++
        // Still `running` right after its own catch: the platform hasn't recorded the end yet. Ask again.
        if (probe.status === 'running' && held.tries < cfg.confirmTries) {
          run.confirmAt = now + cfg.confirmDelayMs
          return
        }
        dropHeldEnd(run, store)
      }
      if (wasFinal) reopen(probe.status)
      noteResumed(run, now)
      run.checkedAt = now
      run.probeFailures = 0
      run.expiresAt = Math.max(run.expiresAt, now + cfg.maxAgeMs)
      const overdue = run.expectBy === null || now >= run.expectBy
      // A run that is on time knows where it is better than the platform's one word does (a sleeping run is
      // `running` to some). One that is late, or was paused, lost or never started, takes the platform's word.
      const ask = overdue || !(run.status === 'running' || run.status === 'waiting')
      const changed = ask ? setStatus(run, probe.status, now) : false
      if (run.expectBy !== null && now < run.expectBy) {
        // Not overdue (a long wait checked at half retention): nothing to back off from.
        run.nextCheckAt = Math.min(run.expectBy, now + cfg.maxCheckEveryMs)
      } else backOff(run, now, cfg)
      // "Checked, still going": the app hears that the tracker is alive.
      const said = !changed && sayStillSo(run, now, cfg)
      if (changed || wasFinal) sendBy(run, now)
      else if (said) sendPaced(run, now, cfg, rand)
      return
    }
    case 'gone': {
      if (held) {
        // Nothing to confirm it with: the run's own word stands.
        finish(
          run,
          store,
          { status: 'errored', by: 'workflow', at: held.at, error: held.error, stepKeys: held.stepKeys }, // prettier-ignore
          now,
          cfg,
        )
        return
      }
      run.nextCheckAt = null
      if (wasFinal) return
      if (setStatus(run, 'lost', now)) sendBy(run, now)
      return
    }
    case 'unread': {
      if (early) {
        run.nextCheckAt = null
        return
      }
      run.probeFailures++
      const wait = Math.min(cfg.checkBaseMs * 2 ** (run.probeFailures - 1), cfg.maxCheckEveryMs)
      if (held) {
        // The run's code reported an error and the platform can't say whether that was its end. An end is not
        // taken back once the app has it, so it stays held; the run shows as lost until the platform answers.
        run.confirmAt =
          now + Math.min(cfg.confirmDelayMs * 2 ** run.probeFailures, cfg.maxCheckEveryMs)
        if (run.probeFailures >= cfg.probeTries && setStatus(run, 'lost', now)) sendBy(run, now)
        return
      }
      if (wasFinal) {
        run.nextCheckAt = run.probeFailures < cfg.probeTries ? now + wait : null
        return
      }
      run.nextCheckAt = now + wait
      if (run.probeFailures >= cfg.probeTries && setStatus(run, 'lost', now)) sendBy(run, now)
      return
    }
  }
}

/**
 * A check that found the run as it was is told to the app, so it knows the tracker is alive, but not at every
 * check: an open run page has the tracker check every two seconds, and each one told was a delivery and a
 * row written for nothing new. Whether it was told.
 */
function sayStillSo(run: RunState, now: number, cfg: TrackerConfig): boolean {
  if (now - run.statusAt < cfg.stillSoEveryMs) return false
  run.statusAt = now
  run.runRev = ++run.rev
  return true
}
