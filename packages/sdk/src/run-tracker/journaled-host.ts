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
 * What of a run's own words the journal keeps, for a host that must not keep some of them (a secret's value).
 * Each is given what the run's code said and answers what is written down in its place; the run itself goes
 * on with what it said. One that throws keeps nothing of what it was given.
 */
export interface JournalFilter {
  name?(name: string): string
  output?(value: unknown): unknown
  error?(error: unknown): unknown
}

/** What is written down for something its filter could not look through. */
export const NOT_KEPT = '[not kept]'

/** A name as text, all of it; a value with no text of its own is no name. */
function wholeName(name: unknown): string {
  try {
    return typeof name === 'string' ? name : String(name)
  } catch {
    return ''
  }
}

/**
 * The host with every durable call journaled. A step's start and end are reported inside the step, so one the
 * platform answers from its record on a replay reports nothing. The platform calls pass through untouched.
 */
export function journaledHost(
  host: WorkflowHost,
  journal: RunJournal,
  kept: JournalFilter = {},
): WorkflowHost {
  const shown = <T>(filter: ((given: T) => T) | undefined, given: T, otherwise: T): T => {
    if (!filter) return given
    try {
      return filter(given)
    } catch {
      return otherwise
    }
  }
  // A name is looked through whole and cut to the length kept after: cut first, a word the filter takes out
  // could stay in part where the cut fell.
  const nameOf = (name: string) =>
    stepName(kept.name ? shown(kept.name, wholeName(name), NOT_KEPT) : name)
  const outputOf = (value: unknown) => shown(kept.output, value, NOT_KEPT)
  const errorOf = (error: unknown) => shown(kept.error, error, new Error(NOT_KEPT))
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
  /**
   * The inline nodes and blocks that have begun and not ended, by kind and name: an end is the end of the one
   * begun last.
   */
  const begun = new Map<string, StepRef[]>()
  const marker =
    (kind: 'inline' | 'block') =>
    (name: string, what: 'start' | 'end' | 'failed', error?: unknown): void => {
      if (what === 'start') {
        const ref = journal.ref(nameOf(name), kind)
        const open = begun.get(`${kind}:${ref.name}`) ?? []
        begun.set(`${kind}:${ref.name}`, open)
        open.push(ref)
        journal.marked(ref, 'start')
        return
      }
      const ref = begun.get(`${kind}:${stepName(nameOf(name))}`)?.pop()
      if (ref) journal.marked(ref, what, error === undefined ? undefined : errorOf(error))
    }
  return {
    mark: marker('inline'),
    markBlock: marker('block'),
    startWorkflow: (options) => host.startWorkflow(options),
    workflowStatus: (instanceId, options) => host.workflowStatus(instanceId, options),
    getInstance: (instanceId, options) => host.getInstance(instanceId, options),
    callScript: (options) => host.callScript(options),
    async do(name, config, fn) {
      const ref = journal.ref(nameOf(name), 'do')
      const limit = config?.retries?.limit ?? journal.options.retry.limit
      let lastAttempt = 1
      try {
        return await host.do(name, config, async (ctx: StepAttempt) => {
          const attempt = ctx?.attempt ?? 1
          lastAttempt = attempt
          journal.stepStarted(ref, attempt, config)
          try {
            const out = await fn(ctx)
            journal.stepEnded(ref, attempt, { output: outputOf(out) }, config)
            return out
          } catch (err) {
            journal.stepEnded(ref, attempt, { error: errorOf(err), final: attempt > limit }, config)
            throw err
          }
        })
      } catch (err) {
        // The step is over: the attempt that ran last failed for good (out of retries, an error that is not
        // retried, a timeout). Held back a moment: the attempt itself has most often said so already, and on
        // a replay the platform answers a failed step from its record, every time the code is run again.
        journal.stepEnded(ref, lastAttempt, { error: errorOf(err), final: true }, config, 'hold')
        throw err
      }
    },
    async sleep(name, duration) {
      const ref = journal.ref(nameOf(name), 'sleep')
      // A duration that can't be read: when it ends is not known, and it is told from a replay like a time is.
      const ms = expectedMs(duration, Number.POSITIVE_INFINITY)
      const until = Date.now() + (Number.isFinite(ms) ? ms : 0)
      const done = host.sleep(name, duration)
      const replayed = await began(ref, until, ms, done)
      await done
      journal.waitEnded(ref, undefined, undefined, replayed)
    },
    async sleepUntil(name, at) {
      const ref = journal.ref(nameOf(name), 'sleep')
      const done = host.sleepUntil(name, at)
      // However near the time is: a time already past is over at once on the first run of the code as well.
      const replayed = await began(ref, timeOf(at), Number.POSITIVE_INFINITY, done)
      await done
      journal.waitEnded(ref, undefined, undefined, replayed)
    },
    async waitForEvent<T>(name: string, options: Parameters<WorkflowHost['waitForEvent']>[1]) {
      const ref = journal.ref(nameOf(name), 'event')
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
        journal.waitEnded(ref, undefined, { error: errorOf(err) }, replayed)
        throw err
      }
      journal.waitEnded(ref, outputOf(payload), undefined, replayed)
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
