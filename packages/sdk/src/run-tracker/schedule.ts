// When a run's tracker next has something to do.
import { FINAL } from './wire.js'
import type { RunState, TrackerConfig } from './tracker-state.js'

/** Whether the platform should be asked now. */
export function probeDue(run: RunState, now: number): boolean {
  if (run.confirmAt !== null && run.confirmAt <= now) return true
  return run.nextCheckAt !== null && run.nextCheckAt <= now
}

export function sendDue(run: RunState, now: number): boolean {
  return run.rev > run.ackedRev && run.nextSendAt !== null && run.nextSendAt <= now
}

/** Makes everything due now: the platform is asked and the app is sent to (the flush call). */
export function nudge(run: RunState, now: number, cfg: TrackerConfig): boolean {
  // One captured flush call, sent again and again, is not a platform check and a send each time.
  if (now - run.lastFlushAt < cfg.minFlushGapMs) return false
  run.lastFlushAt = now
  // The time set for confirming a held end is left alone: asking now is extra, and `applyProbe` does not count it.
  if (!FINAL.has(run.status)) run.nextCheckAt = now
  if (run.rev > run.ackedRev) run.nextSendAt = Math.max(now, run.sendAfter)
  return true
}

/** Whatever is unsent goes now, as far as the back-off allows. */
export function sendNow(run: RunState, now: number): void {
  if (run.rev > run.ackedRev) run.nextSendAt = Math.max(now, run.sendAfter)
}

/** An alarm this long overdue is one that will not come: the object died in its handler, retries and all. */
const STALE_ALARM_MS = 30_000

/**
 * The time to set the alarm to, or null when the one already set fires soon enough (it re-arms when it fires).
 * An alarm long overdue is not one to wait for: without this a tracker that died in its alarm never set
 * another, and its run was never sent or expired.
 */
export function alarmToSet(run: RunState, now: number): number | null {
  const next = nextAlarm(run)
  const stale = run.alarmAt !== null && run.alarmAt < now - STALE_ALARM_MS
  return run.alarmAt !== null && !stale && run.alarmAt <= next ? null : next
}

/** When the tracker next has something to do. */
export function nextAlarm(run: RunState): number {
  const times = [run.expiresAt]
  if (run.confirmAt !== null) times.push(run.confirmAt)
  if (run.nextCheckAt !== null) times.push(run.nextCheckAt)
  if (run.rev > run.ackedRev && run.nextSendAt !== null) times.push(run.nextSendAt)
  // A record being read is read on, part by part, without a pause.
  if (run.history && !run.history.done) times.push(0)
  // A time that is no time is never waited for: the alarm that would set would never come.
  const due = times.filter(Number.isFinite)
  return due.length ? Math.min(...due) : 0
}
