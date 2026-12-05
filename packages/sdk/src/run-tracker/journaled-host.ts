// The journal put around a workflow: its step host and its run body, decorated. What codegen wraps every
// workflow in, whatever provider runs it.
import type { StepAttempt, WorkflowHost } from '../runtime.js'
import { expectedMs } from './expected-ms.js'
import { settlesWithin, type RunJournal } from './journal.js'
import { stepName, type StepRef } from './wire.js'

/**
 * A wait answered this quickly was answered from the platform's record: the run's code is being run again from
 * the top (a replay), and this wait is one it is already past.
 */
const REPLAY_MS = 50

/**
 * The host with every durable call journaled. A step's start and end are reported inside the step, so one the
 * platform answers from its record on a replay reports nothing. The platform calls pass through untouched.
 */
export function journaledHost(host: WorkflowHost, journal: RunJournal): WorkflowHost {
  /**
   * Reports a wait's start, unless the wait is over at once: then it is one a replay is passing again, its start
   * is not reported a second time, and its end is held for the next event to take along. A replay of a run with
   * many waits is then one call to the tracker, not two for every wait it has ever made. Returns whether it was.
   */
  async function began(
    ref: StepRef,
    until: number,
    ms: number,
    done: Promise<unknown>,
  ): Promise<boolean> {
    // A wait too short to tell from a replay is reported in full.
    const replayed = ms > 2 * REPLAY_MS && (await settlesWithin(done, REPLAY_MS))
    if (!replayed) journal.waiting(ref, until)
    return replayed
  }
  /** The inline nodes that have begun and not ended, by name: an end is the end of the one begun last. */
  const begun = new Map<string, StepRef[]>()
  return {
    mark(name, what, error) {
      if (what === 'start') {
        const ref = journal.ref(name, 'inline')
        const open = begun.get(ref.name) ?? []
        begun.set(ref.name, open)
        open.push(ref)
        journal.marked(ref, 'start')
        return
      }
      const ref = begun.get(stepName(name))?.pop()
      if (ref) journal.marked(ref, what, error)
    },
    startWorkflow: (options) => host.startWorkflow(options),
    workflowStatus: (instanceId, options) => host.workflowStatus(instanceId, options),
    getInstance: (instanceId, options) => host.getInstance(instanceId, options),
    callScript: (options) => host.callScript(options),
    async do(name, config, fn) {
      const ref = journal.ref(name, 'do')
      const limit = config?.retries?.limit ?? journal.options.retry.limit
      let lastAttempt = 1
      try {
        return await host.do(name, config, async (ctx: StepAttempt) => {
          const attempt = ctx?.attempt ?? 1
          lastAttempt = attempt
          journal.stepStarted(ref, attempt, config)
          try {
            const out = await fn(ctx)
            journal.stepEnded(ref, attempt, { output: out }, config)
            return out
          } catch (err) {
            journal.stepEnded(ref, attempt, { error: err, final: attempt > limit }, config)
            throw err
          }
        })
      } catch (err) {
        // The step is over: the attempt that ran last failed for good (out of retries, an error that is not
        // retried, a timeout). Held back a moment: the attempt itself has most often said so already, and on
        // a replay the platform answers a failed step from its record, every time the code is run again.
        journal.stepEnded(ref, lastAttempt, { error: err, final: true }, config, 'hold')
        throw err
      }
    },
    async sleep(name, duration) {
      const ref = journal.ref(name, 'sleep')
      // A duration that can't be read: when it ends is not known, and it is told from a replay like a time is.
      const ms = expectedMs(duration, Number.POSITIVE_INFINITY)
      const until = Date.now() + (Number.isFinite(ms) ? ms : 0)
      const done = host.sleep(name, duration)
      const replayed = await began(ref, until, ms, done)
      await done
      journal.waitEnded(ref, undefined, undefined, replayed)
    },
    async sleepUntil(name, at) {
      const ref = journal.ref(name, 'sleep')
      const done = host.sleepUntil(name, at)
      // However near the time is: a time already past is over at once on the first run of the code as well.
      const replayed = await began(ref, timeOf(at), Number.POSITIVE_INFINITY, done)
      await done
      journal.waitEnded(ref, undefined, undefined, replayed)
    },
    async waitForEvent<T>(name: string, options: Parameters<WorkflowHost['waitForEvent']>[1]) {
      const ref = journal.ref(name, 'event')
      const ms = expectedMs(options?.timeout, journal.options.waitTimeoutMs)
      const until = Date.now() + ms
      const done = host.waitForEvent<T>(name, options)
      const replayed = await began(ref, until, ms, done)
      let payload: T
      try {
        payload = await done
      } catch (err) {
        // Timed out: the wait is over, and the run may well catch this and go on. Where it was the platform
        // stopping the run instead, the tracker reopens the wait once the platform has said so.
        journal.waitEnded(ref, undefined, { error: err }, replayed)
        throw err
      }
      journal.waitEnded(ref, payload, undefined, replayed)
      return payload
    },
  }
}

/** A time as the journal keeps it; one that can't be read is now, and the platform judges the value itself. */
function timeOf(at: Date | number): number {
  const ms = at instanceof Date ? at.getTime() : at
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : Date.now()
}

/** A run's body with its start and its end, either way, journaled. */
export async function journaledRun<T>(journal: RunJournal, body: () => Promise<T>): Promise<T> {
  journal.runStarted()
  try {
    const output = await body()
    await journal.ended({ output })
    return output
  } catch (err) {
    await journal.ended({ error: err })
    throw err
  }
}
