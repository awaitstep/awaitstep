import {
  FINAL,
  MAX_RUN_STEPS,
  stepKey,
  type JournalEvent,
  type RunIdentity,
  type RunStatus,
} from './wire.js'
import { cleanEvent } from './clean-event.js'
import { cleanIdentity } from './clean-identity.js'
import { mergeStep } from './merge-step.js'
import {
  newRun,
  REVIVE_SLACK_MS,
  type RunState,
  type StepRow,
  type TrackerStore,
  type TrackerConfig,
} from './tracker-state.js'
import {
  finish,
  lastHeardAt,
  lateInline,
  pauseBefore,
  progress,
  reopenRun,
  codeStarted,
  noteResumed,
  sendBy,
  sendPaced,
} from './transitions.js'

/**
 * Whether this event is a durable step that had completed running again, in a run of the code that started
 * after it had. A replay never runs such a step, it is given its kept result: the platform is running it
 * anew. Two things do that. A run restarted without having ended (a paused run, restarted, which keeps its
 * instance and creation time) runs every step again, from its first. And on occasion a platform runs one
 * step twice, having not kept its result (1 run in 10,000 on a real account), with the steps before it kept.
 * So the run's first step running again is a restart, and any other is that step alone starting over.
 */
function ranAgain(run: RunState, e: JournalEvent, stored: StepRow, codeAt: number): boolean {
  if (!codeAt || FINAL.has(run.status)) return false
  if (e.t !== 'step-start' && e.t !== 'step-end') return false
  return (
    stored.kind === 'do' &&
    stored.status === 'complete' &&
    stored.ended_at !== null &&
    stored.ended_at < codeAt &&
    e.at >= codeAt
  )
}

/**
 * Merges a batch of journal events. Returns the run (a new one when the batch starts a generation), or the
 * run as it was for a batch that is not this run's or not one at all. Never throws, whatever it is given.
 */
export function applyEvents(
  current: RunState | undefined,
  store: TrackerStore,
  given: RunIdentity,
  unchecked: JournalEvent[],
  now: number,
  cfg: TrackerConfig,
  rand: () => number = Math.random,
): RunState | undefined {
  const id = cleanIdentity(given, now)
  if (!id || !Array.isArray(unchecked)) return current
  // A tracker is one run's. A batch that names another does not rename it.
  if (current && !(id.workflow === current.workflow && id.runId === current.runId && id.tenant === current.tenant)) return current // prettier-ignore
  const events = unchecked.flatMap((e) => cleanEvent(e, now) ?? [])
  let run = current
  if (run) {
    // The start path can't know the creation time. It says `created` once the platform has taken a new
    // instance under this id, which a platform does only when the one before is over or forgotten. So it starts
    // the record over only for a run the tracker has as over or lost, and only after everything held of it. A
    // batch with no creation time that is not the start path's (a platform that gives none) starts nothing over.
    const created = events.find((e) => e.t === 'created')
    const reused =
      id.createdAt === 0
        ? !!created &&
          (FINAL.has(run.status) || run.status === 'lost') &&
          created.at > Math.max(run.lastEventAt, run.endedAt ?? 0) + REVIVE_SLACK_MS
        : run.instanceAt !== 0 && id.createdAt > run.instanceAt
    if (reused) {
      store.clear()
      run = undefined
    } else if (id.createdAt !== 0) {
      if (run.instanceAt === 0) run.instanceAt = id.createdAt
      // The run before this one, still talking: nothing of it is wanted.
      else if (id.createdAt < run.instanceAt) return run
    }
  }
  const fresh = !run
  run ??= newRun(id, now, cfg)
  // Said by whoever hosts the tracker, and the same for as long as the run lives: kept from the first that says it.
  if (id.deploy && !run.deploy) run.deploy = id.deploy
  const before = run.rev
  const statusBefore = run.status
  // Which run of the code is speaking. A newer one than the tracker has heard from means the code has started
  // from the top again, whatever of its words lands first. A journal that does not say is known by its first
  // line alone.
  const { codeAt } = id
  if (codeAt > run.codeStartedAt) codeStarted(run, store, codeAt)

  for (const e of events) {
    if (e.t === 'created') {
      if (run.lastEventAt === 0) progress(run, e.at, e.expectBy, 'queued', now, cfg)
      continue
    }
    if (e.t === 'run-start') {
      // The run's own first line, after its end: the instance was restarted. A replay can't come after an end,
      // and a start that was merely late carries a time before it.
      if (FINAL.has(run.status) && run.endedAt !== null && e.at > run.endedAt)
        reopenRun(run, 'running', now, cfg, e.at)
      if (!codeAt) codeStarted(run, store, e.at)
      progress(run, e.at, e.expectBy, 'running', now, cfg)
      continue
    }
    if (e.t === 'run-end') {
      if (FINAL.has(run.status)) continue
      // From a run of the code that has since started again: the run went on, so this was not its end.
      if ((codeAt || e.at) < run.codeStartedAt) continue
      if (e.status === 'complete') {
        finish(
          run,
          store,
          { status: 'complete', by: 'workflow', at: e.at, output: e.output, stepKeys: e.stepKeys },
          now,
          cfg,
        )
      } else if (!run.heldEnd || e.at > run.heldEnd.at) {
        // An error may be the platform stopping the run (a pause, a terminate), not its code. Only the platform
        // knows which, so the end is held until it has been asked.
        run.startedAt = run.startedAt === 0 ? e.at : run.startedAt
        run.heldEnd = { error: e.error, at: e.at, stepKeys: e.stepKeys, tries: 0 }
        run.confirmAt = now + cfg.confirmDelayMs
      }
      continue
    }
    // The life before a restart, still talking: nothing of it is wanted.
    if (run.restartedAt && e.at <= run.restartedAt) continue
    const key = stepKey(e)
    const stored = store.step(key)
    const again = !!stored && ranAgain(run, e, stored, codeAt)
    if (again && run.firstStep?.key === key) {
      // Restarted: what was reported before this run of the code is the life before.
      run.restartedAt = codeAt - 1
      run.firstStep = null
      // A pause of the life before says nothing about this one's waits.
      run.pausedAt = 0
      run.resumedAt = 0
    }
    if (e.t === 'step-start' && e.kind === 'do' && !(run.firstStep && run.firstStep.at <= e.at))
      run.firstStep = { key, at: e.at }
    const { restartedAt } = run
    // A wait that is still going, reported again: only the code run from the top does that, so the run is
    // going, whether or not its first line has landed yet.
    if (e.t === 'wait-start' && stored && stored.ended_at === null) noteResumed(run, e.at)
    // The step as the life before left it: this life's events start it over, in whatever order they land.
    const past =
      !!stored &&
      ((restartedAt > 0 && e.at > restartedAt && lastHeardAt(stored) <= restartedAt) || again)
    const prev: StepRow | undefined = past
      ? { ...stored, status: stored.kind === 'do' || stored.kind === 'inline' || stored.kind === 'block' ? 'running' : 'waiting', attempt: 0, output: null, error: null, started_at: null, ended_at: null, wait_until: null, attempts: null, paused_for: 0 } // prettier-ignore
      : stored
    const pause = e.t === 'wait-start' ? pauseBefore(run, e.at) : undefined
    const merged = mergeStep(prev, e, pause) ?? (past ? prev : null)
    const next = merged && lateInline(run, merged)
    if (!next) {
      // Nothing new in it, so the run's own position doesn't move, but for a wait reported again while it is
      // still going: the code was run again in the middle of it (a resume, a new isolate), and the run is at
      // that wait, not at the first line it has just reported.
      if (e.t === 'wait-start' && stored && stored.ended_at === null && !past)
        progress(run, e.at, e.expectBy, 'waiting', now, cfg)
      continue
    }
    const status = e.t === 'wait-start' ? 'waiting' : 'running'
    if (!stored && run.stepCount >= MAX_RUN_STEPS) {
      // More steps than a tracker keeps for one run: the step is not recorded, the run is still followed.
      progress(run, e.at, e.expectBy, status, now, cfg)
      continue
    }
    next.rev = ++run.rev
    store.saveStep(next)
    if (!stored) run.stepCount++
    // A wait whose end is already here started before it: the run is past it.
    if (e.t === 'wait-start' && next.ended_at !== null) continue
    progress(run, e.at, e.expectBy, status, now, cfg)
  }

  if (fresh && run.rev === 0) run.runRev = ++run.rev
  if (run.rev > before) {
    // The first word of a run and a change of state go at once; steps of a run in progress are paced.
    const going = (x: RunStatus) => x === 'running' || x === 'waiting' || x === 'queued'
    const urgent =
      fresh || (run.status !== statusBefore && !(going(run.status) && going(statusBefore)))
    if (FINAL.has(run.status)) {
      if (run.nextSendAt === null) sendBy(run, now)
    } else if (urgent) sendBy(run, now)
    else sendPaced(run, now, cfg, rand)
  }
  return run
}
