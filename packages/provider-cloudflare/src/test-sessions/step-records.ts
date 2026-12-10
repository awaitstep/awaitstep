import { TEST_STEP_ERROR_LIMIT, type TestInstanceSteps, type TestRunStep } from '@awaitstep/codegen'
import {
  applyEvents,
  applyProbe,
  cleanEvent,
  isOpen,
  stepKey,
  TRACKER_DEFAULTS,
  type ErrorInfo,
  type JournalEvent,
  type RunIdentity,
  type RunState,
  type StepRow,
  type StepTry,
  type TrackerStore,
} from '@awaitstep/sdk'
import { TRACKED_WORKFLOW } from '../codegen/run-tracker.js'

/** The newest instances, and steps of one instance, a session keeps. */
export const MAX_INSTANCES = 20
export const MAX_STEPS = 500
/** What a session's records may hold in all; the oldest instances go first. */
export const MAX_BYTES = 2_000_000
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

const KIND = {
  do: 'do',
  sleep: 'sleep',
  event: 'waitForEvent',
  inline: 'inline',
  block: 'block',
} as const

/**
 * One of the journal's events as a test session's entry printed it: whose run it is, the event, and whether
 * the entry cut the output it carries.
 */
export interface StepEvent {
  run: RunIdentity
  event: JournalEvent
  cut: boolean
}

/**
 * The start of a line a session's entry writes to stdout for one of its journal's events. `token` is
 * a random value the runner makes when the session starts and writes only
 * into the test entry, which prints through a `console.log` held before the
 * workflow's code runs. So that code never sees the token (it is in no API
 * response either). It can still reach the printer the entry puts where the
 * tracker's binding would be, as a deployed workflow's code can reach its own
 * tracker, so a marked line is no proof the journal wrote it: every line is
 * bounded field by field, and says something only of the session's own runs
 * to the person whose session it is.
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
 * The journal event a line carries, or null when it is not a well-formed one for this marker. The marker may
 * follow whatever the runtime puts before a logged line. The event comes back as the tracker's own rules keep
 * one (`cleanEvent`), with its name and its error held to a test's limits.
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
  const given = value as Record<string, unknown>
  const { runId, createdAt, codeAt } = given
  if (typeof runId !== 'string' || runId.length === 0 || runId.length > MAX_INSTANCE_ID) return null
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) return null
  if (codeAt !== undefined && (typeof codeAt !== 'number' || !Number.isFinite(codeAt))) return null
  const said = given['event']
  if (!said || typeof said !== 'object' || Array.isArray(said)) return null
  const event = cleanEvent(said as JournalEvent, Date.now())
  if (!event) return null
  // The entry cuts them already; a line it did not write is held to the same.
  if ('name' in event) event.name = event.name.slice(0, MAX_NAME) || 'step'
  if ('error' in event && event.error) {
    event.error = {
      name: event.error.name.slice(0, MAX_ERROR_NAME),
      message: event.error.message.slice(0, TEST_STEP_ERROR_LIMIT + 1),
    }
  }
  return {
    run: { workflow: TRACKED_WORKFLOW, runId, createdAt, ...(codeAt !== undefined && { codeAt }) },
    event,
    cut: given['cut'] === true,
  }
}

interface Kept {
  /** Steps were reported before this record began (the instance was dropped as one of the oldest). */
  incomplete: boolean
  /** The run as its tracker would hold it, and its steps in the order they were first heard of. */
  run: RunState | undefined
  steps: Map<string, StepRow>
  store: TrackerStore
  /** The steps whose output the entry cut. */
  cut: Set<string>
  bytes: number
}

/** A run's steps where a tracker keeps them, in memory, and no more of them than a test keeps. */
function storeOf(kept: Pick<Kept, 'steps' | 'incomplete'>): TrackerStore {
  const { steps } = kept
  return {
    step: (key) => steps.get(key),
    saveStep(row) {
      if (!steps.has(row.key) && steps.size >= MAX_STEPS) {
        kept.incomplete = true
        return
      }
      steps.set(row.key, row)
    },
    openSteps: () => [...steps.values()].filter(isOpen),
    changedSince: (rev) => [...steps.values()].filter((s) => s.rev > rev).sort((a, b) => a.rev - b.rev), // prettier-ignore
    stepsWithError: (error) => [...steps.values()].filter((s) => s.error === error),
    // Outputs are cleared once the app has them; a test's are read from here.
    clearOutputs: () => {},
    clear: () => steps.clear(),
  }
}

/**
 * A test session's step records, in memory, by instance. Each instance is kept as the run tracker of a
 * deployed workflow keeps a run: the journal's events are merged by the tracker's own rules, so a test run
 * lists the steps the same run would list when deployed. Its limits are Cloud's test runner's.
 */
export class StepRecords {
  #instances = new Map<string, Kept>()
  #bytes = 0
  #dropped = new Set<string>()

  #keep(instanceId: string): Kept {
    const steps = new Map<string, StepRow>()
    const kept: Kept = { incomplete: this.#dropped.has(instanceId), run: undefined, steps, store: undefined as never, cut: new Set(), bytes: 0 } // prettier-ignore
    kept.store = storeOf(kept)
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
    const instanceId = given.run.runId
    const kept = this.#instances.get(instanceId) ?? this.#keep(instanceId)
    // Past the whole budget an instance keeps its steps' states only: not
    // what they returned, nor their errors, so it never grows past it.
    const full = kept.bytes + sizeOf(given.event) > MAX_BYTES
    const event = full ? bare(given.event) : given.event
    const now = Date.now()
    kept.run = applyEvents(kept.run, kept.store, given.run, [event], now, TRACKER_DEFAULTS)
    // A tracker holds an errored end until the platform says the run was not paused instead. Nothing
    // pauses a test session's run: the end is the run's own.
    if (kept.run?.heldEnd) {
      applyProbe(kept.run, kept.store, { kind: 'ended', status: 'errored' }, now, TRACKER_DEFAULTS)
    }
    if (given.cut && 'name' in event) kept.cut.add(stepKey(event))
    const added = sizeOf(event)
    kept.bytes += added
    this.#bytes += added
    // The instance written to stays; older ones go until the records fit.
    while (this.#bytes > MAX_BYTES && this.#instances.size > 1) {
      if (this.#instances.keys().next().value === instanceId) break
      this.#dropOldest()
    }
  }

  read(instanceId: string): TestInstanceSteps {
    const kept = this.#instances.get(instanceId)
    if (!kept)
      return this.#dropped.has(instanceId) ? { steps: [], incomplete: true } : { steps: [] }
    return {
      steps: [...kept.steps.values()].map((row) => testStep(row, kept.cut.has(row.key))),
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
  const mine = `"runId":${JSON.stringify(instanceId)}`
  for (const line of lines) {
    if (!line.includes(mine)) continue
    const event = parseStepMarker(line, marker)
    if (event && event.run.runId === instanceId) records.write(event)
  }
  return records.read(instanceId)
}

/** About what an event adds to the records: its output and error, as text. */
function sizeOf(event: JournalEvent): number {
  let size = 64
  if ('name' in event) size += event.name.length
  if ('output' in event && event.output) size += event.output.length
  if ('error' in event && event.error) size += event.error.name.length + event.error.message.length
  return size
}

/** An event with what it says happened, and nothing of what was returned or thrown. */
function bare(event: JournalEvent): JournalEvent {
  const kept = { ...event }
  if ('output' in kept) delete kept.output
  if ('error' in kept && kept.t !== 'mark') delete kept.error
  return kept
}

const iso = (at: number) => new Date(at).toISOString()

/** A step as its tracker keeps it, in the shape a test run's pane reads. */
function testStep(row: StepRow, cut: boolean): TestRunStep {
  const step: TestRunStep = {
    name: row.name,
    kind: KIND[row.kind],
    // The tracker counts a name's uses from 0; a shown step's place among them starts at 1.
    index: row.idx + 1,
    status: row.status === 'retrying' ? 'running' : row.status,
    attemptCount: Math.max(1, row.attempt),
  }
  if (row.started_at !== null) step.start = iso(row.started_at)
  if (row.ended_at !== null) step.end = iso(row.ended_at)
  if (row.error) step.error = JSON.parse(row.error) as ErrorInfo
  if (row.output !== null) {
    try {
      step.output = JSON.parse(row.output)
      if (cut) step.outputTruncated = true
    } catch {
      // A cut output no longer parses: it is shown as the text it is.
      step.output = row.output
      step.outputTruncated = true
    }
  } else if (cut) step.outputTruncated = true
  // An inline node's are the tracker's count of the times it ran, not tries of a step.
  const tries = row.kind === 'do' && row.attempts ? (JSON.parse(row.attempts) as StepTry[]) : []
  if (tries.length > 0) {
    step.attempts = tries.map((t) => ({
      // Only the last tries are kept, so each says which it is.
      number: t.n,
      ...(t.startedAt !== null && { start: iso(t.startedAt) }),
      ...(t.endedAt !== null && { end: iso(t.endedAt) }),
      ...(t.error && { error: t.error }),
    }))
  }
  return step
}
