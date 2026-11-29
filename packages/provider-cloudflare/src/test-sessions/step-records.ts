import { TEST_STEP_ERROR_LIMIT, type TestInstanceSteps, type TestRunStep } from '@awaitstep/codegen'

/** The newest instances, and steps of one instance, a session keeps. */
export const MAX_INSTANCES = 20
export const MAX_STEPS = 500
/** What a session's records may hold in all; the oldest instances go first. */
export const MAX_BYTES = 2_000_000
/** Tries of one step kept with their errors; later ones still count. */
export const MAX_ATTEMPTS = 25
/** A step's name as kept: the workflow's code names its steps. */
export const MAX_NAME = 200
/**
 * The longest marker line read; a longer one is not a step event. The entry
 * keeps its lines under `MARKER_LINE_BUDGET`, so this only stops a line it
 * did not write.
 */
export const MAX_MARKER_LINE = 64 * 1024
/** What the entry lets one line grow to before it drops the step's output. */
export const MARKER_LINE_BUDGET = 48 * 1024
/** Dropped instances remembered, to answer `incomplete` for them. */
const MAX_DROPPED = 1_000
/** An instance id as the API takes one. */
const MAX_INSTANCE_ID = 100
/** An error's name as kept. */
const MAX_ERROR_NAME = 100
/** The range a `Date` can hold, in ms either side of the epoch. */
const MAX_TIME = 8.64e15

const KINDS = new Set(['do', 'sleep', 'waitForEvent'])
const EVENTS = new Set(['attempt', 'attemptFailed', 'done', 'failed', 'waiting'])
const SETTLED = new Set(['complete', 'errored'])

/** What a test run's step wrapper reports of one step, one marker line each. */
export interface StepEvent {
  instanceId: string
  name: string
  kind: 'do' | 'sleep' | 'waitForEvent'
  /** 1-based occurrence of (kind, name) in the run. */
  index: number
  /** An attempt began or failed, the step finished or failed, or a wait began. */
  event: 'attempt' | 'attemptFailed' | 'done' | 'failed' | 'waiting'
  at: number
  attempt?: number
  error?: { name: string; message: string }
  output?: unknown
  outputTruncated?: boolean
}

/**
 * The start of a line a session's step wrapper writes to stdout. `token` is
 * a random value the runner makes when the session starts and writes only
 * into the test entry, which prints through a `console.log` held before the
 * workflow's code runs. So that code never sees the token (it is in no API
 * response either) and cannot print a line that reads as a step. A line is
 * still bounded field by field, as one the entry did not write.
 */
export function stepMarker(token: string): string {
  return `\u001eawaitstep-step:${token} `
}

/** A new random token for `stepMarker`: 128 bits, hex. */
export function stepToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Whether a line of output is a step line of this session's, to be kept out of its Output. */
export function isStepLine(line: string, marker: string): boolean {
  return line.includes(marker)
}

/**
 * The step event a line carries, or null when it is not a well-formed one for
 * this marker. The marker may follow whatever the runtime puts before a
 * logged line.
 */
export function parseStepMarker(line: string, marker: string): StepEvent | null {
  const at = line.indexOf(marker)
  if (at < 0 || line.length > MAX_MARKER_LINE) return null
  let value: unknown
  try {
    value = JSON.parse(line.slice(at + marker.length))
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const e = value as Record<string, unknown>
  const instanceId = e['instanceId']
  if (typeof instanceId !== 'string' || instanceId.length === 0) return null
  if (instanceId.length > MAX_INSTANCE_ID) return null
  if (typeof e['name'] !== 'string') return null
  if (typeof e['kind'] !== 'string' || !KINDS.has(e['kind'])) return null
  if (typeof e['event'] !== 'string' || !EVENTS.has(e['event'])) return null
  if (!Number.isInteger(e['index']) || (e['index'] as number) < 1) return null
  // A time a `Date` cannot hold would throw when the record is read.
  if (typeof e['at'] !== 'number' || !(Math.abs(e['at']) <= MAX_TIME)) return null
  const attempt = e['attempt']
  if (attempt !== undefined && (!Number.isInteger(attempt) || (attempt as number) < 1)) return null
  const error = errorOf(e['error'])
  if (e['error'] !== undefined && !error) return null
  return {
    instanceId,
    name: e['name'].slice(0, MAX_NAME),
    kind: e['kind'] as StepEvent['kind'],
    index: e['index'] as number,
    event: e['event'] as StepEvent['event'],
    at: e['at'],
    ...(attempt !== undefined && { attempt: attempt as number }),
    ...(error && { error }),
    ...(e['output'] !== undefined && { output: e['output'] }),
    ...(e['outputTruncated'] === true && { outputTruncated: true }),
  }
}

function errorOf(value: unknown): { name: string; message: string } | null {
  if (!value || typeof value !== 'object') return null
  const { name, message } = value as Record<string, unknown>
  if (typeof name !== 'string' || typeof message !== 'string') return null
  // The entry cuts them already; a line it did not write is held to the same.
  return {
    name: name.slice(0, MAX_ERROR_NAME),
    message: message.slice(0, TEST_STEP_ERROR_LIMIT + 1),
  }
}

interface Kept {
  /** Steps were reported before this record began (the instance was dropped as one of the oldest). */
  incomplete: boolean
  steps: Map<string, TestRunStep>
  bytes: number
}

/**
 * A test session's step records, in memory, by instance. A record is keyed
 * by its step's kind, name and occurrence in the run, so the engine replaying
 * `run` after a suspension reports the same record again and changes nothing
 * that has settled. Its shape and limits are Cloud's test runner's.
 */
export class StepRecords {
  #instances = new Map<string, Kept>()
  #bytes = 0
  #dropped = new Set<string>()

  #keep(instanceId: string): Kept {
    const kept: Kept = { incomplete: this.#dropped.has(instanceId), steps: new Map(), bytes: 0 }
    this.#instances.set(instanceId, kept)
    while (this.#instances.size > MAX_INSTANCES) this.#dropOldest()
    return kept
  }

  #dropOldest(): void {
    const [id, oldest] = this.#instances.entries().next().value!
    this.#bytes -= oldest.bytes
    this.#instances.delete(id)
    this.#dropped.add(id)
    if (this.#dropped.size > MAX_DROPPED) {
      this.#dropped.delete(this.#dropped.values().next().value!)
    }
  }

  write(given: StepEvent): void {
    const kept = this.#instances.get(given.instanceId) ?? this.#keep(given.instanceId)
    // Past the whole budget an instance keeps its steps' states only: not
    // what they returned, nor their errors, so it never grows past it.
    const write =
      kept.bytes + sizeOf(given) > MAX_BYTES
        ? { ...given, output: undefined, outputTruncated: undefined, error: undefined }
        : given
    const name = write.name.slice(0, MAX_NAME)
    const key = `${write.kind}:${name}:${write.index}`
    let step = kept.steps.get(key)
    if (!step) {
      if (kept.steps.size >= MAX_STEPS) {
        kept.incomplete = true
        return
      }
      step = { name, kind: write.kind, index: write.index, status: 'running', attemptCount: 0 }
      kept.steps.set(key, step)
    }
    apply(step, write)
    const added = sizeOf(write)
    kept.bytes += added
    this.#bytes += added
    // The instance written to stays; older ones go until the records fit.
    while (this.#bytes > MAX_BYTES && this.#instances.size > 1) {
      if (this.#instances.keys().next().value === write.instanceId) break
      this.#dropOldest()
    }
  }

  read(instanceId: string): TestInstanceSteps {
    const kept = this.#instances.get(instanceId)
    if (!kept)
      return this.#dropped.has(instanceId) ? { steps: [], incomplete: true } : { steps: [] }
    return {
      steps: [...kept.steps.values()],
      ...(kept.incomplete && { incomplete: true }),
    }
  }
}

/** One instance's steps from a run of output lines, oldest first. */
export function stepsFromLines(
  lines: Iterable<string>,
  marker: string,
  instanceId: string,
): TestInstanceSteps {
  const records = new StepRecords()
  // Most lines are other instances' or not steps: skip them before parsing.
  const mine = `"instanceId":${JSON.stringify(instanceId)}`
  for (const line of lines) {
    if (!line.includes(mine)) continue
    const event = parseStepMarker(line, marker)
    if (event && event.instanceId === instanceId) records.write(event)
  }
  return records.read(instanceId)
}

/** About what an event adds to the records: its output and error, as text. */
function sizeOf(write: StepEvent): number {
  let size = Math.min(write.name.length, MAX_NAME) + 64
  if (write.output !== undefined) size += JSON.stringify(write.output)?.length ?? 0
  if (write.error) size += write.error.name.length + write.error.message.length
  return size
}

const iso = (at: number) => new Date(at).toISOString()

function apply(step: TestRunStep, write: StepEvent): void {
  const at = iso(write.at)
  if (write.event === 'attempt' || write.event === 'attemptFailed') {
    const n = Math.max(1, write.attempt ?? 1)
    if (n > MAX_ATTEMPTS) {
      if (write.event === 'attempt') step.attemptCount = Math.max(step.attemptCount, n)
      else if (write.error) step.error = write.error
      return
    }
    const attempts = (step.attempts ??= [])
    const attempt = (attempts[n - 1] ??= {})
    if (write.event === 'attempt') {
      attempt.start = at
      step.start ??= at
      step.attemptCount = Math.max(step.attemptCount, n)
      if (!SETTLED.has(step.status)) step.status = 'running'
    } else {
      attempt.end = at
      if (write.error) {
        attempt.error = write.error
        step.error = write.error
      }
    }
    // Dense, oldest first, whatever order the events came in.
    for (let i = 0; i < attempts.length; i++) attempts[i] ??= {}
    return
  }
  if (write.event === 'waiting') {
    // A replayed wait is called again: what it ended as stands.
    if (SETTLED.has(step.status)) return
    step.status = 'waiting'
    step.start ??= at
    step.attemptCount = Math.max(step.attemptCount, 1)
    return
  }
  // A replay calls a settled sleep or wait again, and rethrows a failed step
  // its code caught: when and how it ended stands.
  if (SETTLED.has(step.status)) return
  step.end = at
  step.attemptCount = Math.max(step.attemptCount, 1)
  const last = step.attempts?.at(-1)
  if (last && !last.end) last.end = at
  if (write.event === 'done') {
    step.status = 'complete'
    delete step.error
    if (write.output !== undefined) step.output = write.output
    if (write.outputTruncated) step.outputTruncated = true
  } else {
    step.status = 'errored'
    if (write.error) step.error = write.error
  }
}
