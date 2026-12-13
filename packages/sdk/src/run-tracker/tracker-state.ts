// What a run's tracker holds, and what it is given to work with. No I/O: a provider keeps the state and the
// step rows wherever it can (a Durable Object's SQLite on Cloudflare), and the tests keep them in a Map.
import type { ErrorInfo, RunIdentity, RunStatus, StepKind } from './wire.js'

/** The tracker's timings and limits. */
export interface TrackerConfig {
  /** How long an errored end is held before the platform is asked whether the run is really over. */
  confirmDelayMs: number
  /** How often a held end is asked about while the platform still says `running`. */
  confirmTries: number
  /** The first gap between checks of a run that is overdue and still alive; it doubles from there. */
  checkBaseMs: number
  /** The longest gap between checks: half the platform's retention, so an end is seen before it is forgotten. */
  maxCheckEveryMs: number
  /** Failed checks in a row before the run is `lost`. */
  probeTries: number
  /** The gap between sends while a run goes on. */
  paceMs: number
  /** The least time between two "checked, still as it was" told to the app, however often the run is checked. */
  stillSoEveryMs: number
  /** Share of a gap added at random, so trackers that start together don't send together. */
  jitter: number
  /** How long an end waits for steps still open or missing before it is sent. */
  settleMs: number
  /**
   * The first gap after a failed send. It doubles up to `outageSendDelayMs` and stays there for the first
   * `outageSendTries` failures (an app that is down for a while is tried again soon after it is back), then
   * doubles on up to `maxSendDelayMs` (an address that never answers costs little).
   */
  sendDelayMs: number
  outageSendDelayMs: number
  outageSendTries: number
  maxSendDelayMs: number
  /**
   * How long the app may go on refusing a run's deliveries, with none taken, before the tracker gives the
   * run up: an app that is up and says no for a day is not going to say yes, and a run nobody takes must
   * not cost a request an hour for as long as its instance lives.
   */
  maxRefusedMs: number
  sendTimeoutMs: number
  /** The least time between two flush calls that are acted on: a flush is a platform check and a send. */
  minFlushGapMs: number
  /** How long the tracker stays after the app has the run's end. */
  ttlMs: number
  /** How long the tracker stays after the last sign of life, acked or not. */
  maxAgeMs: number
  maxDeliveryBytes: number
  /** Delivered outputs larger than this are dropped from the tracker once the app has them. */
  clearOutputOver: number
}

/** The timings a deployed tracker runs with. */
export const TRACKER_DEFAULTS: TrackerConfig = {
  confirmDelayMs: 10_000,
  confirmTries: 5,
  checkBaseMs: 60_000,
  maxCheckEveryMs: 36 * 3_600_000,
  probeTries: 3,
  paceMs: 10_000,
  stillSoEveryMs: 60_000,
  jitter: 0.2,
  settleMs: 2_000,
  sendDelayMs: 5_000,
  // With the gap's own spread (up to twice): a try at least every two minutes for about half an hour.
  outageSendDelayMs: 60_000,
  outageSendTries: 30,
  maxSendDelayMs: 3_600_000,
  maxRefusedMs: 24 * 3_600_000,
  sendTimeoutMs: 10_000,
  minFlushGapMs: 1_000,
  ttlMs: 24 * 3_600_000,
  maxAgeMs: 30 * 24 * 3_600_000,
  maxDeliveryBytes: 512 * 1024,
  clearOutputOver: 4096,
}

/** A step as the tracker keeps it. The names are its columns'. */
export interface StepRow {
  key: string
  name: string
  kind: StepKind
  idx: number
  status: 'running' | 'retrying' | 'waiting' | 'complete' | 'errored'
  attempt: number
  output: string | null
  /** JSON of an ErrorInfo. */
  error: string | null
  started_at: number | null
  ended_at: number | null
  wait_until: number | null
  /**
   * JSON of the step's last tries (`StepTry[]`), oldest first; null for none. For an inline node, JSON of how
   * often it ran and when it last began and ended (`InlineRuns`).
   */
  attempts: string | null
  /** The pause (the run's `pausedAt`) this wait's end was last moved for; 0 for none. */
  paused_for: number
  rev: number
}

/** Everything the tracker holds about its run but the steps. */
export interface RunState {
  workflow: string
  runId: string
  tenant?: string
  /** The deploy the run is pinned to, where whoever hosts the tracker says so. */
  deploy?: string
  /** Set by the tracker when it first sees a run under this id; higher replaces at the app. */
  generation: number
  /** The platform's creation time for the instance; 0 until the run's own code reports. */
  instanceAt: number
  status: RunStatus
  /** The time the status was established: an event older than this doesn't change it. */
  statusAt: number
  endedBy: 'workflow' | 'platform' | null
  startedAt: number
  endedAt: number | null
  output: string | null
  error: ErrorInfo | null
  lastEventAt: number
  checkedAt: number
  expectBy: number | null
  nextCheckAt: number | null
  checks: number
  probeFailures: number
  /** An errored end the run's code reported, waiting for the platform to confirm it. */
  heldEnd: { error?: ErrorInfo; at: number; stepKeys?: string[]; tries: number } | null
  confirmAt: number | null
  stepKeys: string[] | null
  stepCount: number
  rev: number
  runRev: number
  ackedRev: number
  /** The run's own fields as the app last acked them: a later part need not carry them again. */
  ackedRunRev: number
  /** Answers in a row saying a run we have as over is going. One is not enough: it may be a stale reading. */
  revive: number
  /** The end the run was reopened after (a restart): what its steps reported before then is the life before. */
  restartedAt: number
  /**
   * The durable step this life of the run reached first: the earliest started the tracker has heard of. A
   * restart of a run that had not ended is known by it running again ({@link applyEvents}).
   */
  firstStep: { key: string; at: number } | null
  /** When the run's code last started from the top: the latest first line it reported. */
  codeStartedAt: number
  /** When the run was last paused, as far as the tracker knows; 0 when it never was. */
  pausedAt: number
  /** When the run was first heard from again after that pause; behind `pausedAt` while it is paused. */
  resumedAt: number
  /**
   * How far the platform's own record has been read for this end: the last event read, and whether that was
   * all of it. Null until it is wanted. Read once per end: it is a round trip for every event in it.
   */
  history: { cursor: number; done: boolean; failures: number } | null
  lastFlushAt: number
  nextSendAt: number | null
  /** No send before this: the back-off after a failure or a 429. */
  sendAfter: number
  lastSentAt: number
  sendFailures: number
  /** When the app first refused a delivery since it last took one; 0 (or absent, in a state kept by an earlier tracker) for none. */
  refusedSince?: number
  expiresAt: number
  alarmAt: number | null
}

/**
 * Whether a step is still going as far as the tracker knows: it has no end, or it is an inline node that has an
 * end from an earlier run of the code and is running again.
 */
export const isOpen = (s: StepRow): boolean =>
  s.ended_at === null || (s.kind === 'inline' && s.status === 'running')

/** Where the tracker keeps its run's steps. */
export interface TrackerStore {
  step(key: string): StepRow | undefined
  saveStep(row: StepRow): void
  /** The steps that are open ({@link isOpen}). */
  openSteps(): StepRow[]
  /** Steps changed after `rev`, oldest change first. */
  changedSince(rev: number): Iterable<StepRow>
  stepsWithError(error: string): StepRow[]
  clearOutputs(uptoRev: number, over: number): void
  clear(): void
}

/** What the platform says about a run when asked. */
export type PlatformAnswer =
  | {
      kind: 'ended'
      status: 'complete' | 'errored' | 'terminated'
      output?: string | null
      error?: ErrorInfo
    }
  | { kind: 'alive'; status: 'queued' | 'running' | 'waiting' }
  | { kind: 'paused' }
  /** The platform has no such instance: never created under this name, or past its retention. */
  | { kind: 'gone' }
  /** No answer. */
  | { kind: 'unread' }

/** An event this much newer than a run's end means the instance may be running again (a restart). */
export const REVIVE_SLACK_MS = 1_000

/** A run the tracker has just heard of. */
export function newRun(id: RunIdentity, now: number, cfg: TrackerConfig): RunState {
  return {
    workflow: id.workflow,
    runId: id.runId,
    tenant: id.tenant,
    deploy: id.deploy,
    generation: now,
    instanceAt: id.createdAt,
    status: 'queued',
    statusAt: 0,
    endedBy: null,
    startedAt: 0,
    endedAt: null,
    output: null,
    error: null,
    lastEventAt: 0,
    checkedAt: now,
    expectBy: null,
    nextCheckAt: null,
    checks: 0,
    probeFailures: 0,
    heldEnd: null,
    confirmAt: null,
    stepKeys: null,
    stepCount: 0,
    rev: 0,
    runRev: 0,
    ackedRev: 0,
    ackedRunRev: 0,
    revive: 0,
    restartedAt: 0,
    firstStep: null,
    codeStartedAt: 0,
    pausedAt: 0,
    resumedAt: 0,
    history: null,
    lastFlushAt: 0,
    nextSendAt: null,
    sendAfter: 0,
    lastSentAt: 0,
    sendFailures: 0,
    refusedSince: 0,
    expiresAt: now + cfg.maxAgeMs,
    alarmAt: null,
  }
}

/** The run's tracker, by name. As JSON: no value of one part, whatever characters it holds, reads as another's. */
export const trackerName = (r: { tenant?: string; workflow: string; runId: string }) =>
  JSON.stringify([r.tenant ?? '', r.workflow, r.runId])
