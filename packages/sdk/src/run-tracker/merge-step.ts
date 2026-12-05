import { stepKey, type JournalEvent } from './wire.js'
import type { StepRow } from './tracker-state.js'

type StepEvent = Extract<JournalEvent, { name: string }>

/**
 * The step after an event, or null when the event adds nothing (a replay, a duplicate, an older attempt).
 * `pause`: the pause the run came out of before this event, for a wait it reports again.
 */
export function mergeStep(
  prev: StepRow | undefined,
  e: StepEvent,
  pause?: { at: number; ms: number },
): StepRow | null {
  const base: StepRow = prev ?? {
    key: stepKey(e),
    name: e.name,
    kind: e.kind,
    idx: e.index,
    status: 'running',
    attempt: 0,
    output: null,
    error: null,
    started_at: null,
    ended_at: null,
    wait_until: null,
    paused_for: 0,
    rev: 0,
  }
  const next = { ...base }
  const startedAt = base.started_at === null ? e.at : Math.min(base.started_at, e.at)
  switch (e.t) {
    case 'step-start':
      if (base.ended_at !== null && e.at > base.ended_at) {
        // Started again after its own end: the run was resumed or restarted and the step is running anew.
        Object.assign(next, { status: 'running', attempt: e.attempt, ended_at: null, error: null })
        break
      }
      next.started_at = startedAt
      if (e.attempt > base.attempt) {
        // A later attempt has started: whatever an earlier one reported, and whenever, the step is running.
        Object.assign(next, { status: 'running', attempt: e.attempt, ended_at: null, error: null })
      } else if (
        e.attempt === base.attempt &&
        base.ended_at === null &&
        base.status !== 'retrying'
      ) {
        // An end beats its own attempt's start that lands after it, a "retrying" end included.
        next.status = 'running'
      }
      break
    case 'step-end': {
      next.started_at = startedAt
      if (e.attempt < base.attempt) break
      const final = base.status === 'complete' || base.status === 'errored'
      // An earlier attempt's end that lands late changes nothing; a retry never undoes a final end; the same
      // end again (a replay rethrowing a recorded failure) is not news; of two different final ends for one
      // attempt the later one stands.
      if (final && e.attempt === base.attempt) {
        if (e.status === 'retrying' || e.status === base.status || e.at < (base.ended_at ?? 0))
          break
      }
      next.status = e.status
      next.attempt = e.attempt
      next.output = e.output ?? base.output
      next.error = e.status === 'complete' ? null : e.error ? JSON.stringify(e.error) : base.error
      next.ended_at = e.status === 'retrying' ? null : e.at
      break
    }
    case 'wait-start':
      next.started_at = startedAt
      // The earliest start's `until` stands, in whatever order they land: a replay works it out again from a
      // later clock. Its end may have landed first.
      if (base.wait_until === null || (base.started_at !== null && e.at < base.started_at))
        next.wait_until = e.until
      // Begun before a pause and still going after it: it ends later by as long as the pause was, and no later
      // than the run's code, counting the whole wait again from the resume, now says. Once for each pause,
      // however often the wait is reported after it.
      else if (
        pause &&
        base.ended_at === null &&
        base.started_at !== null &&
        base.started_at < pause.at &&
        base.paused_for !== pause.at
      ) {
        next.wait_until = Math.max(base.wait_until, Math.min(e.until, base.wait_until + pause.ms))
        next.paused_for = pause.at
      }
      if (!prev) next.status = 'waiting'
      break
    case 'wait-end':
      next.started_at = startedAt
      // The earliest end stands, in whatever order they land: a replay reports the wait again from a later clock.
      if (base.ended_at !== null && e.at >= base.ended_at) break
      Object.assign(next, {
        status: e.error ? 'errored' : 'complete',
        ended_at: e.at,
        output: e.output ?? null,
        error: e.error ? JSON.stringify(e.error) : null,
      })
      break
  }
  const same = (Object.keys(next) as (keyof StepRow)[]).every((k) => next[k] === base[k])
  return prev && same ? null : next
}
