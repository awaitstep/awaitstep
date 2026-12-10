import {
  MAX_ATTEMPT,
  ERROR_MESSAGE_CHARS,
  ERROR_NAME_CHARS,
  isSafeText,
  MAX_STEPS,
  MAX_WAIT_MS,
  OUTPUT_CHARS,
  safeText,
  STEP_KEY,
  STEP_KEYS_CHARS,
  stepName,
  whole,
  type ErrorInfo,
  type JournalEvent,
} from './wire.js'

/** The kinds a platform keeps a record of. An inline node or a block is the journal's alone, and has its own event. */
export const STEP_KINDS: ReadonlySet<string> = new Set(['do', 'sleep', 'event'])
const MARKS: ReadonlySet<string> = new Set(['start', 'end', 'failed'])
const STEP_ENDS: ReadonlySet<string> = new Set(['complete', 'errored', 'retrying'])
/** What a failure that came with no error is kept as. */
const NO_ERROR: ErrorInfo = { name: 'Error', message: '' }

/** A kept text, cut to the most that is kept; undefined stays undefined, anything else is no text. */
export const cleanText = (v: unknown): string | null | undefined =>
  v === undefined ? undefined : typeof v === 'string' ? safeText(v.slice(0, OUTPUT_CHARS)) : null

/** An error with a name and a message of the kept lengths, whatever was given for them. */
export function cleanError(v: unknown): ErrorInfo | undefined {
  if (!v || typeof v !== 'object') return undefined
  const { name, message } = v as { name?: unknown; message?: unknown }
  return {
    name: safeText((typeof name === 'string' ? name : 'Error').slice(0, ERROR_NAME_CHARS)),
    message: safeText((typeof message === 'string' ? message : '').slice(0, ERROR_MESSAGE_CHARS)),
  }
}

/**
 * The steps a run's end lists, each once, and no more of them than the app takes as missing: a list is kept
 * with the run for as long as its tracker lives, and looked through whenever its end is sent.
 */
function cleanKeys(given: unknown): string[] | undefined {
  if (!Array.isArray(given)) return undefined
  const keys = new Set<string>()
  let chars = 0
  for (const k of given) {
    if (typeof k !== 'string' || !STEP_KEY.test(k) || !isSafeText(k) || keys.has(k)) continue
    chars += k.length
    if (keys.size >= MAX_STEPS || chars > STEP_KEYS_CHARS) break
    keys.add(k)
  }
  return [...keys]
}

/**
 * An event as the tracker keeps it, or null for one that can't be placed. Everything the app's own check asks
 * of a delivery is made true here, at the one door events come in by: whole times, a name and a key of the kept
 * length, cut texts. A row the app would refuse is refused with everything sent after it, for as long as the
 * tracker lives, so no value a workflow can produce (a sleep of 1500.5 ms, a name of 600 letters) may make one.
 */
export function cleanEvent(given: JournalEvent, now: number): JournalEvent | null {
  const e = given as JournalEvent & Record<string, unknown>
  if (!e || typeof e !== 'object') return null
  // Nothing has happened after it was heard of: a clock that runs ahead does not put a time in the future,
  // which the app refuses.
  const at = whole(e.at, now)
  if (at === null) return null
  // Nor is anything expected, or any wait over, further off than a platform lets a run wait.
  const far = now + MAX_WAIT_MS
  const expectBy = whole(e.expectBy, far) ?? at
  if (e.t === 'created' || e.t === 'run-start') return { t: e.t, at, expectBy }
  if (e.t === 'run-end') {
    if (e.status !== 'complete' && e.status !== 'errored') return null
    return {
      t: 'run-end',
      status: e.status,
      output: cleanText(e.output),
      error: cleanError(e.error),
      at,
      stepKeys: cleanKeys(e.stepKeys),
    }
  }
  const index = whole(e.index, 999_999_999)
  if (index === null || index !== e.index) return null
  if (e.t === 'mark') {
    if ((e.kind !== 'inline' && e.kind !== 'block') || !MARKS.has(e.what)) return null
    const error = e.what === 'failed' ? (cleanError(e.error) ?? NO_ERROR) : undefined
    return { t: 'mark', name: stepName(e.name), kind: e.kind, index, what: e.what, error, at, expectBy } // prettier-ignore
  }
  if (!STEP_KINDS.has(e.kind)) return null
  const ref = { name: stepName(e.name), kind: e.kind, index }
  switch (e.t) {
    case 'step-start':
      return { t: e.t, ...ref, attempt: whole(e.attempt, MAX_ATTEMPT) || 1, at, expectBy }
    case 'step-end':
      if (!STEP_ENDS.has(e.status)) return null
      return {
        t: e.t,
        ...ref,
        attempt: whole(e.attempt, MAX_ATTEMPT) || 1,
        status: e.status,
        output: cleanText(e.output),
        error: cleanError(e.error),
        at,
        expectBy,
      }
    case 'wait-start':
      return { t: e.t, ...ref, until: whole(e.until, far) ?? at, at, expectBy }
    case 'wait-end':
      return { t: e.t, ...ref, output: cleanText(e.output), error: cleanError(e.error), at, expectBy } // prettier-ignore
    default:
      return null
  }
}
