// Asking Cloudflare about a workflow instance through the Worker's own Workflows binding: its status, and its
// record of the run where the binding can be subscribed to. No REST API and no token. Emitted into a deployed
// bundle as it is, beside the run tracker that calls it.
import {
  ATTEMPT_ERROR_CHARS,
  ATTEMPTS_KEPT,
  ERROR_MESSAGE_CHARS,
  ERROR_NAME_CHARS,
  OUTPUT_CHARS,
  STEP_NAME_CHARS,
  stepKey,
  valueText,
  whole,
  type ErrorInfo,
  type HistorySlice,
  type PlatformAnswer,
  type PlatformRecord,
  type PlatformStep,
  type StepKind,
} from '#awaitstep/run-tracker/index'

/** As much of the binding as is used: `subscribe` is not on every runtime that has Workflows. */
interface InstanceHandle {
  status(): Promise<{
    status: string
    output?: unknown
    error?: { name?: unknown; message?: unknown }
  }>
  subscribe?(options: { cursor: number; filter: string[] }): Promise<HistorySubscription>
}
interface HistorySubscription {
  next(): Promise<{ done?: boolean; value?: unknown }>
}
export interface WorkflowBinding {
  get(id: string): Promise<unknown>
}

/** Released, so nothing keeps the tracker awake: a handle is an RPC stub where the binding is one. */
const dispose = (x: unknown) => (x as Partial<Disposable> | undefined)?.[Symbol.dispose]?.()

function errorOf(given: unknown, messageChars = ERROR_MESSAGE_CHARS): ErrorInfo | null {
  const err = given as { name?: unknown; message?: unknown } | undefined
  if (!err || typeof err !== 'object') return null
  return {
    name: (typeof err.name === 'string' ? err.name : 'Error').slice(0, ERROR_NAME_CHARS),
    message: (typeof err.message === 'string' ? err.message : '').slice(0, messageChars),
  }
}

/** What the platform says of the instance now. Never throws: no answer is `unread`. */
export async function probeInstance(
  binding: WorkflowBinding | undefined,
  runId: string,
): Promise<PlatformAnswer> {
  if (!binding) return { kind: 'unread' }
  let status: Awaited<ReturnType<InstanceHandle['status']>>
  try {
    const instance = (await binding.get(runId)) as InstanceHandle
    try {
      status = await instance.status()
    } finally {
      dispose(instance)
    }
  } catch (err) {
    // `instance.not_found`: never created under this binding, or past the platform's retention.
    return /not[._ ]found/i.test(String(err)) ? { kind: 'gone' } : { kind: 'unread' }
  }
  switch (status.status) {
    case 'complete':
    case 'errored':
    case 'terminated':
      return {
        kind: 'ended',
        status: status.status,
        output: valueText(status.output, OUTPUT_CHARS),
        error: errorOf(status.error) ?? undefined,
      }
    case 'paused':
    case 'waitingForPause':
      return { kind: 'paused' }
    case 'queued':
    case 'running':
    case 'waiting':
      return { kind: 'alive', status: status.status }
    default:
      return { kind: 'unread' }
  }
}

/** An event of the platform's record, as far as it is used. */
interface HistoryEvent {
  eventId?: number
  type?: string
  timestamp: number
  /** The step's name and which use of it this is, from 1: `charge-2`. */
  stepName?: string
  attempt?: number
  output?: unknown
  error?: unknown
  durationMs?: number
}

/**
 * The events asked for. Reading is a round trip an event, and `step_started` and `attempt_completed` say
 * nothing the others don't: left out, a step is two events, not four.
 */
const WANTED = [
  'workflow_running',
  'workflow_completed',
  'workflow_errored',
  'workflow_terminated',
  'attempt_started',
  'attempt_errored',
  'step_completed',
  'step_errored',
  'sleep_started',
  'sleep_completed',
  'wait_started',
  'wait_completed',
  'wait_timed_out',
]
const KIND: Record<string, StepKind> = { step: 'do', attempt: 'do', sleep: 'sleep', wait: 'event' }
const ENDS = new Set(['workflow_completed', 'workflow_errored', 'workflow_terminated'])

/**
 * Takes the platform's events one at a time and keeps of each only what a step row needs, cut to the lengths
 * the journal keeps. The event itself is not held: a step's output can be a megabyte on the platform, and a
 * record of a few hundred of those held whole is more memory than the tracker has.
 */
export function historyReader() {
  const steps = new Map<string, PlatformStep>()
  let endedAt: number | null = null
  let chars = 0

  function take(e: HistoryEvent): void {
    if (!e || typeof e.type !== 'string') return
    const at = whole(e.timestamp)
    if (at === null) return
    if (ENDS.has(e.type)) endedAt = at
    // A run the platform set going again is not over.
    else if (e.type === 'workflow_running') endedAt = null
    const kind = KIND[e.type.slice(0, e.type.indexOf('_'))]
    const named = typeof e.stepName === 'string' ? e.stepName.match(/^([^]*)-(\d+)$/) : null
    if (!kind || !named) return
    const name = named[1] ?? ''
    const index = Number(named[2]) - 1
    // A name the journal would have cut, or a use past what is counted, can't be matched to the journal's step.
    if (name.length === 0 || name.length > STEP_NAME_CHARS) return
    if (!Number.isSafeInteger(index) || index < 0 || index > 999_999_999) return
    const key = stepKey({ name, kind, index })
    const s: PlatformStep = steps.get(key) ?? {
      key,
      name,
      kind,
      idx: index,
      status: kind === 'do' ? 'running' : 'waiting',
      attempt: kind === 'do' ? 1 : 0,
      output: null,
      error: null,
      startedAt: null,
      endedAt: null,
      waitUntil: null,
      attempts: [],
    }
    steps.set(key, s)
    const tries = (s.attempts ??= [])
    const held = (s.output?.length ?? 0) + (s.error?.message.length ?? 0)
    switch (e.type) {
      case 'wait_started':
        s.startedAt ??= at
        break
      case 'sleep_started':
        s.startedAt ??= at
        s.waitUntil ??= whole(at + (whole(e.durationMs) ?? Number.NaN))
        break
      case 'attempt_started':
        // The step's own start is not asked for (see WANTED): its first attempt began with it.
        s.startedAt ??= at
        s.attempt = Math.max(s.attempt, whole(e.attempt, 1_000_000) || 1)
        s.status = 'running'
        s.error = null
        tries.push({ n: s.attempt, startedAt: at, endedAt: null, error: null })
        if (tries.length > ATTEMPTS_KEPT) tries.shift()
        break
      case 'attempt_errored': {
        s.status = 'retrying'
        s.error = errorOf(e.error)
        const last = tries.at(-1)
        if (last) Object.assign(last, { endedAt: at, error: errorOf(e.error, ATTEMPT_ERROR_CHARS) })
        break
      }
      case 'step_completed':
      case 'sleep_completed':
      case 'wait_completed': {
        s.status = 'complete'
        s.endedAt = at
        s.error = null
        s.output = e.output === undefined ? null : valueText(e.output, OUTPUT_CHARS)
        const last = tries.at(-1)
        if (last && last.endedAt === null) last.endedAt = at
        break
      }
      case 'step_errored':
      case 'wait_timed_out':
        s.status = 'errored'
        s.endedAt = at
        s.error = errorOf(e.error) ?? s.error
        break
    }
    chars += (s.output?.length ?? 0) + (s.error?.message.length ?? 0) - held
  }

  return {
    /** Never throws: an event that is not what it should be is passed over. */
    add(e: unknown): void {
      try {
        take(e as HistoryEvent)
      } catch {
        // Passed over.
      }
    },
    /** The letters of output and error text kept so far. */
    get chars(): number {
      return chars
    },
    record: (): PlatformRecord => ({ steps: [...steps.values()], endedAt }),
  }
}

/**
 * The most read from a run's record in one go: events, time, and letters of output kept. The last is what
 * bounds memory: outputs are cut as they arrive, and a reading stops once it holds this much of them.
 */
export const HISTORY_LIMITS = { events: 2000, ms: 5_000, chars: 4 * 1024 * 1024 }

/** A binding with no `subscribe` (a local runtime), or an instance the platform no longer has. */
const noRecord = (err: unknown) =>
  err instanceof TypeError || /not[._ ](a function|implemented|supported|found)/i.test(String(err))

/**
 * A part of the platform's record of a run, from the event after `cursor`, through the binding's `subscribe()`.
 * Null where there is no record to read (the binding has no `subscribe`, the instance is gone). A reading that
 * stops at a limit or fails returns what it got, with `done` false: the next one goes on from its cursor.
 * Never throws, never takes longer than its limit, and never holds an event: each is reduced as it arrives.
 */
export async function readHistory(
  binding: WorkflowBinding | undefined,
  runId: string,
  cursor = 0,
  limits = HISTORY_LIMITS,
): Promise<HistorySlice | null> {
  if (!binding) return null
  const reader = historyReader()
  const deadline = Date.now() + limits.ms
  let timer: ReturnType<typeof setTimeout> | null = null
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), limits.ms)
  })
  let getting: Promise<InstanceHandle> | undefined
  let instance: InstanceHandle | undefined
  let opening: Promise<HistorySubscription> | undefined
  let sub: HistorySubscription | undefined
  let last = cursor
  let taken = 0
  let done = false
  let numbered = false
  try {
    getting = Promise.resolve().then(() => binding.get(runId) as Promise<InstanceHandle>)
    instance = (await Promise.race([getting, late])) ?? undefined
    if (instance) {
      if (typeof instance.subscribe !== 'function') return null
      opening = instance.subscribe({ cursor, filter: WANTED })
      sub = (await Promise.race([opening, late])) ?? undefined
    }
    while (sub && taken < limits.events && reader.chars < limits.chars && Date.now() < deadline) {
      const next = await Promise.race([sub.next(), late])
      if (!next) break
      if (next.done) {
        done = true
        break
      }
      const e = next.value as HistoryEvent | undefined
      if (!e || typeof e !== 'object') continue
      // Whatever a cursor means to the platform (from it, or after it), no event is taken twice.
      if (typeof e.eventId === 'number') {
        numbered = true
        if (e.eventId <= last) continue
        last = e.eventId
      }
      reader.add(e)
      taken++
    }
    // Events with no number can't be gone on from: what was read is all there will be.
    if (taken && !numbered) done = true
  } catch (err) {
    if (!sub && noRecord(err)) return null
    // Anything else is this reading's failure, not the record's absence: the next one tries again.
  } finally {
    // No timer, subscription or handle left behind: the tracker must be free to sleep.
    clearTimeout(timer)
    try {
      // What answered too late to be used is closed when it does answer.
      if (sub) dispose(sub)
      else opening?.then(dispose).catch(() => {})
      if (instance) dispose(instance)
      else getting?.then(dispose).catch(() => {})
    } catch {
      // Already gone.
    }
  }
  return { record: reader.record(), cursor: last, done }
}
