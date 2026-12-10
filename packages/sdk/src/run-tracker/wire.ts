// What travels between the parts of run reporting: the journal's events to the tracker, and the tracker's
// deliveries to the app.

/**
 * `inline`: code of the run's body that is not a step of the platform's (an inline node). Nothing keeps its
 * result, so it runs again every time the run's code does.
 * `block`: a loop or parallel run as code around steps of its own. It runs again with the code too, but it is
 * one run of the block however often it is replayed: its first start and first end are when it began and ended.
 */
export type StepKind = 'do' | 'sleep' | 'event' | 'inline' | 'block'

/** `unknown`: the run ended and this step's end never reached the tracker. */
export type StepStatus = 'running' | 'retrying' | 'waiting' | 'complete' | 'errored' | 'unknown'

/** `lost`: the run went quiet and the platform could not say what became of it. Not final. */
export type RunStatus =
  'queued' | 'running' | 'waiting' | 'paused' | 'complete' | 'errored' | 'terminated' | 'lost'

export const FINAL: ReadonlySet<RunStatus> = new Set(['complete', 'errored', 'terminated'])

export interface ErrorInfo {
  name: string
  message: string
}

/** Which run a batch of events belongs to. `createdAt` tells a reused instance id from the run before it. */
export interface RunIdentity {
  workflow: string
  runId: string
  /** Managed Cloud: whose run this is. */
  tenant?: string
  /**
   * Which deploy of the workflow the run is pinned to, where one Worker runs many deploys' code and so no
   * token says it. Not part of the tracker's name: a run has one deploy for as long as it lives.
   */
  deploy?: string
  /** When the platform created the instance (`event.timestamp`). */
  createdAt: number
  /**
   * When the run of the code that says this began. A platform runs a workflow's code from the top again after
   * a wait, a pause or a restart, and this tells one such run's words from another's. Set by the journal.
   */
  codeAt?: number
}

/** A step's place in its run. */
export interface StepRef {
  name: string
  kind: StepKind
  /** Nth use of this name and kind in the run, from 0. */
  index: number
}

/** Every event carries `expectBy`: when the next one is due if the run is healthy. */
export type JournalEvent =
  /** From the Worker's own start path: a run that never runs a line is still watched. */
  | { t: 'created'; at: number; expectBy: number }
  | { t: 'run-start'; at: number; expectBy: number }
  | ({ t: 'step-start'; attempt: number; at: number; expectBy: number } & StepRef)
  | ({
      t: 'step-end'
      attempt: number
      status: 'complete' | 'errored' | 'retrying'
      output?: string | null
      error?: ErrorInfo
      at: number
      expectBy: number
    } & StepRef)
  | ({ t: 'wait-start'; until: number; at: number; expectBy: number } & StepRef)
  /** `error`: the wait ended without what it waited for (a timeout). */
  | ({
      t: 'wait-end'
      output?: string | null
      error?: ErrorInfo
      at: number
      expectBy: number
    } & StepRef)
  /** An inline node or a block began, ended or threw. `kind` is `inline` or `block`. */
  | ({
      t: 'mark'
      what: 'start' | 'end' | 'failed'
      error?: ErrorInfo
      at: number
      expectBy: number
    } & StepRef)
  | {
      t: 'run-end'
      status: 'complete' | 'errored'
      output?: string | null
      error?: ErrorInfo
      at: number
      /** Keys of the steps the run executed, so the tracker can say which never reported. */
      stepKeys?: string[]
    }

/**
 * A value as the text that is kept for it: its JSON, cut at `limit`, so a text that was cut is one that no
 * longer parses. Never throws: a value JSON can't hold (a BigInt, a cycle) is kept as a note saying so, since
 * a run must not fail over what its journal can't write down.
 */
export function valueText(value: unknown, limit: number): string | null {
  if (value === undefined || value === null) return null
  let s: unknown
  try {
    s = JSON.stringify(value)
  } catch {
    s = '"[not serialisable]"'
  }
  // A function or a symbol has no JSON.
  if (typeof s !== 'string') return null
  return safeText(cutText(s, limit))
}

/**
 * The first `limit` characters of `text`, as a text of its own. An engine may make a cut that still points
 * into the text it was cut from, so a short cut that is kept keeps the whole of a long text in memory with
 * it. Where one Worker journals every tenant's runs, that memory is everyone's.
 */
export function cutText(text: string, limit: number): string {
  return text.length > limit ? (JSON.parse(JSON.stringify(text.slice(0, limit))) as string) : text
}

const UNSAFE = /\0|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
const UNSAFE_ALL = new RegExp(UNSAFE.source, 'g')

/** Whether a text can be stored anywhere: no NUL, which Postgres refuses, and no half of a character pair. */
export const isSafeText = (s: string) => !UNSAFE.test(s)

/** A text with what can't be stored replaced. Cutting a text can halve a pair, so this comes after the cut. */
export const safeText = (s: string) => (UNSAFE.test(s) ? s.replace(UNSAFE_ALL, '\uFFFD') : s)

/** The most of a step's or a run's output, and of a wait's payload, that is kept: characters of its JSON. */
export const OUTPUT_CHARS = 64 * 1024
/** The most of an error's name and of its message that is kept. */
export const ERROR_NAME_CHARS = 256
export const ERROR_MESSAGE_CHARS = 8 * 1024

/** The longest a workflow's name, a run's id and a tenant's id may be. */
export const WORKFLOW_CHARS = 256
export const RUN_ID_CHARS = 128
export const TENANT_CHARS = 256
export const DEPLOY_CHARS = 128

/** The highest count of a step's tries, or of an inline node's run-throughs, that is kept or taken. */
export const MAX_ATTEMPT = 1_000_000
/** The most steps one delivery carries, and the most of a run's steps that are listed as missing. */
export const MAX_STEPS = 20_000
/**
 * The most steps a tracker keeps for one run, and the app stores for one. Past it a step is not recorded; the
 * run still is. Twice what the platform lets one run have at most (25,000 steps), which leaves room for its
 * sleeps and inline nodes, the platform does not count.
 */
export const MAX_RUN_STEPS = 50_000
/** The most characters of step keys a run's end lists. */
export const STEP_KEYS_CHARS = 256 * 1024
/**
 * How far ahead a wait may end and the next event be expected: past the longest sleep a platform allows (a
 * year on Cloudflare). A time further off is taken as this far off, so no tracker lives on for it.
 */
export const MAX_WAIT_MS = 400 * 24 * 3_600_000
/** How far ahead of the tracker's clock a platform's creation time for a run may be. */
export const CLOCK_AHEAD_MS = 60_000

/** A step's key: its kind, which use of its name this is, and the name. */
export const stepKey = (s: StepRef) => `${s.kind}:${s.index}:${s.name}`

/** The longest a step's name is kept. */
export const STEP_NAME_CHARS = 512
/** What a step's key may be: the one rule for the journal, the tracker and the app. */
export const STEP_KEY = /^(do|sleep|event|inline|block):\d{1,9}:[^]{1,512}$/

/** A step's name as it is kept: text, never empty, cut at the limit. Never throws. */
export function stepName(name: unknown): string {
  let s = ''
  try {
    s = typeof name === 'string' ? name : String(name)
  } catch {
    // A value with no text of its own.
  }
  if (s.length === 0) return '(no name)'
  return safeText(cutText(s, STEP_NAME_CHARS))
}

/** A time or a count as the whole number, from 0 to `max`, that the app takes; null for what is not a number. */
export const whole = (v: unknown, max = Number.MAX_SAFE_INTEGER): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : null

/** One try of a step: when it began and ended, and what it failed with. */
export interface StepTry {
  /** Which try, from 1. */
  n: number
  startedAt: number | null
  endedAt: number | null
  error: ErrorInfo | null
}

/** How many of a step's tries are kept: the last ones. */
export const ATTEMPTS_KEPT = 10
/** The most of a try's error message that is kept. */
export const ATTEMPT_ERROR_CHARS = 512

/** Where the journal's events go. The Durable Object in production; a capture in tests. */
export interface RunSink {
  emit(run: RunIdentity, events: JournalEvent[]): Promise<void>
  /**
   * A call to this sink is none of the calls a platform counts against the run's own code (it writes a line,
   * say): the journal's limit on calls does not apply to it.
   */
  readonly unmetered?: boolean
}

export interface DeliveredStep {
  key: string
  name: string
  kind: StepKind
  index: number
  status: StepStatus
  attempt: number
  /** Null when there is none, or when it was already delivered and cleared: the app keeps what it has. */
  output: string | null
  error: ErrorInfo | null
  startedAt: number | null
  endedAt: number | null
  waitUntil: number | null
  /** Its last tries, oldest first. None for a wait or an inline node. */
  attempts: StepTry[]
  /** The tracker's revision when this step last changed. The app keeps the highest it has seen. */
  rev: number
}

/** One POST (or queue message) from a tracker to the app: the run, and the steps changed since the last ack. */
export interface RunDelivery {
  workflow: string
  runId: string
  tenant?: string
  /** The deploy the run is pinned to, where its host said so (`RunIdentity.deploy`). */
  deploy?: string
  /** Set by the tracker when it first saw the run. A higher one with another `instanceAt` replaces the run. */
  generation: number
  /** The platform's creation time for the instance; 0 while only the start path has reported. */
  instanceAt: number
  /** When the status was established. The app ignores a status older than a control button's press. */
  statusAt: number
  /** Everything up to this revision is in this delivery or an earlier acked one. Echoed back as the ack. */
  rev: number
  /** The tracker's revision of the run's own fields. */
  runRev: number
  status: RunStatus
  /** Who said the run ended: its own code, or the platform when asked. */
  endedBy: 'workflow' | 'platform' | null
  startedAt: number
  endedAt: number | null
  output: string | null
  error: ErrorInfo | null
  /** When the tracker last heard from the run or the platform: "checked, still X". */
  checkedAt: number
  steps: DeliveredStep[]
  /** How many steps the tracker holds in all. */
  stepCount: number
  /** More changed steps follow in the next delivery. */
  more: boolean
  /** Steps the run executed that never reported. Sent with the end. */
  missingSteps: string[]
}

export interface DeliveryAck {
  rev: number
}
