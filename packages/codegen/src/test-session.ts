import type { GeneratedBundle, LocalDevOptions, ProcessLogEntry, RunStepDetail } from './types.js'

/**
 * Where a test session's code actually runs. `'sandbox'` is a Cloudflare
 * container and `'node'` is a child process on the API host (self-host):
 * both run `wrangler dev`. `'managed'` is a runner an extension brings, which
 * runs the code the way its own deployments run and may have no container,
 * process or port at all. A test session never deploys, so none of them needs
 * provider credentials.
 */
export const TEST_SESSION_RUNTIMES = ['sandbox', 'node', 'managed'] as const
export type TestSessionRuntime = (typeof TEST_SESSION_RUNTIMES)[number]

/**
 * What to run, resolved by the API before the runner is called: everything
 * local dev needs plus the identity of the session it belongs to.
 */
export interface TestSessionTarget extends LocalDevOptions {
  /**
   * Identity of the session, chosen by the caller. The runner derives its
   * container/workspace name from it, so a later request can re-attach to a
   * running session from the stored handle alone.
   */
  sessionId: string
  /**
   * Whose session it is. A runner that keeps sessions of many organisations
   * apart, or allows one per workflow, needs to know; the container runners
   * do not read them.
   */
  organizationId?: string
  projectId?: string
  userId?: string
  /**
   * The connection string of each binding's test database, by the binding's
   * name, for the bindings the runner said need one ({@link TestDatabaseSupport}).
   * They hold passwords: never in a log or an error.
   */
  testDatabases?: Record<string, string>
}

/**
 * A binding a runner has no stand-in for, which a session can use only by
 * connecting to a database the person names.
 */
export interface TestDatabaseNeed {
  /** The binding's name in the workflow. */
  name: string
  kind: string
}

/** How a runner says which bindings need a {@link TestDatabaseNeed test database}, and what one may be. */
export interface TestDatabaseSupport {
  /** The binding kinds that take one, so an editor can offer it. */
  readonly kinds: readonly string[]
  /** The graph's bindings that need one before a session can start. */
  needed(ir: unknown): TestDatabaseNeed[]
  /** Why a connection string can't be used, in words that never repeat it; null when it can. */
  problem(connection: string): string | null
}

/**
 * Where to reach a session. A session is recorded before its worker exists,
 * so the process and port are absent until it has started — `stop` must cope
 * with that, which is how a half-started container still gets disposed. A
 * runner with no process or port never sets them.
 */
export interface TestSessionHandle {
  sessionId: string
  /**
   * The runner's own name for the session, as its `containerId()` gave it: a
   * container, a directory, or whatever else the runner finds a session by.
   * Nothing but the runner reads it.
   */
  containerId: string
  processId?: string | null
  port?: number | null
}

/** A handle to a worker that is actually up. */
export interface StartedTestSessionHandle extends TestSessionHandle {
  processId: string
  port: number
}

/** What a started worker reports back about itself; nothing, for a runner with no process or port. */
export interface TestSessionStart {
  processId?: string | null
  port?: number | null
}

/**
 * A runner turning a start or a trigger away for a reason that is the
 * caller's to act on: someone else holds the session, a limit is reached. The
 * API answers with `status` and the message as written, where any other error
 * from a runner reads as the runner failing.
 */
export class TestSessionRefusal extends Error {
  readonly status: number
  /** Seconds until asking again can succeed, when the runner knows. */
  readonly retryAfterSeconds?: number

  constructor(
    message: string,
    status: number,
    options?: { retryAfterSeconds?: number; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'TestSessionRefusal'
    this.status = status
    if (options?.retryAfterSeconds !== undefined) {
      this.retryAfterSeconds = options.retryAfterSeconds
    }
  }
}

/** A response proxied back from the session's worker. */
export interface TestSessionResponse {
  status: number
  body: unknown
}

/**
 * A page of worker output. The cursor is opaque, and deliberately not a
 * timestamp: a container reports its logs as whole stdout/stderr buffers
 * with no per-line clock, so "everything after what I last saw" is the only
 * question both runtimes can answer the same way. Each runner decides what
 * it has to remember to answer that — the container's has to track both
 * buffers, which no single number can do.
 */
export interface TestSessionLogPage {
  entries: ProcessLogEntry[]
  /** Pass back as `after` to continue from here. */
  cursor: string
}

/** How much of a test step's output is kept; a longer one is cut and marked. */
export const TEST_STEP_OUTPUT_LIMIT = 8 * 1024
/** How much of a test step's error message is kept. */
export const TEST_STEP_ERROR_LIMIT = 2 * 1024

/**
 * One step of a test run, in the run page's shape. A cut output is the first
 * {@link TEST_STEP_OUTPUT_LIMIT} bytes as text, with `outputTruncated` set.
 */
export interface TestRunStep extends RunStepDetail {
  outputTruncated?: boolean
}

/** What a runner kept of one test instance's steps, oldest first. */
export interface TestInstanceSteps {
  steps: TestRunStep[]
  /**
   * Earlier steps of this instance were not kept (the runner's record of
   * them was lost): the list holds only what came after.
   */
  incomplete?: boolean
}

/** One time a test session fires one of its schedules. */
export interface TestScheduleFire {
  /** Epoch milliseconds, the start of a minute. */
  at: number
  cron: string
  /** An IANA name; `UTC` for a schedule without one. */
  timezone: string
}

/**
 * Runs a generated bundle somewhere disposable so a workflow can be executed
 * before it is deployed. Implementations are DB-free; the API owns session
 * records, quotas and TTL.
 */
export interface TestSessionRunner {
  readonly runtime: TestSessionRuntime

  /**
   * The provider a session's code is prepared for, when the runner runs one
   * provider's deployments: the workflow is then checked and generated as a
   * deploy to it would be. Without it the workflow's own provider is used.
   */
  readonly provider?: string

  /**
   * `false` when a live session holds nothing from a shared, fixed pool (no
   * container stays up for it): the cap on live sessions everyone holds
   * together, which protects that pool, is then not applied. A runner that
   * does not say is taken to hold one.
   */
  readonly pooled?: boolean

  /**
   * `true` when `start` itself ends the session the workflow had (and may
   * use what that one built). The caller's session running older code is
   * then only recorded as stopped before the new one starts, and `stop` is
   * not called for it.
   */
  readonly replaces?: boolean

  /**
   * Set when some bindings work in a session only through a test database.
   * The API then refuses a start that misses one. A runner that has the real
   * thing, or no such binding, leaves it out.
   */
  readonly testDatabases?: TestDatabaseSupport

  /**
   * `false` when a session runs only its own code, so another workflow or
   * function it calls has nothing to run on. A session then names the steps
   * that make such calls. A runner that does not say is taken to run them.
   */
  readonly runsCalls?: boolean

  /**
   * The runner's name for a session id: a container, a workspace, or any
   * handle of its own. The API stores this when it records the session, so
   * the reaper can dispose a session whose start never reported back.
   */
  containerId(sessionId: string): string

  /**
   * Makes the session ready to take a trigger: for a container runner,
   * scaffolds the workspace, installs dependencies and starts the worker.
   * May throw a `TestSessionRefusal`.
   */
  start(bundle: GeneratedBundle, target: TestSessionTarget): Promise<TestSessionStart>

  /**
   * Runs the session's code with a JSON payload: its `fetch` handler, or
   * whatever a trigger of the deployed workflow would start. May throw a
   * `TestSessionRefusal`.
   */
  trigger(handle: StartedTestSessionHandle, payload: unknown): Promise<TestSessionResponse>

  /** Reads one workflow instance's status out of the running session. */
  instanceStatus(handle: StartedTestSessionHandle, instanceId: string): Promise<TestSessionResponse>

  /**
   * The steps of one instance this session started, or null when the session
   * started no such instance. A runner without it reports status only, and
   * the API says steps are not available for it.
   */
  instanceSteps?(
    handle: StartedTestSessionHandle,
    instanceId: string,
  ): Promise<TestInstanceSteps | null>

  /**
   * Sends an event to an instance the session started, as a deployed
   * workflow's send-event request does. A 404 answer means no such instance
   * (or one another session started). The API calls it only for a workflow
   * with a Wait for Event step.
   */
  sendEvent(
    handle: StartedTestSessionHandle,
    instanceId: string,
    type: string,
    payload: unknown,
  ): Promise<TestSessionResponse>

  /**
   * Ends one instance the session started; the session stays up. A 404
   * answer means no such instance. Optional: a runner whose worker has no
   * way to end an instance leaves it out, and the API answers 501.
   */
  terminate?(handle: StartedTestSessionHandle, instanceId: string): Promise<TestSessionResponse>

  /** Worker output after the given cursor, oldest first. */
  logs(handle: StartedTestSessionHandle, after?: string): Promise<TestSessionLogPage>

  /**
   * Whether a started session's worker is still there to take a trigger. The
   * API asks before it hands a running session back instead of starting one:
   * the record can outlive what it describes. Asking counts as a use of the
   * session, wherever the runner keeps an idle clock of its own. `false` only
   * when the worker is known to be gone; a runner that could not find out
   * answers `true`, and never throws. Optional: a runner without it is taken
   * at its record's word.
   */
  isLive?(handle: StartedTestSessionHandle): Promise<boolean>

  /**
   * Fires the session's schedules at these times, in order, as the platform
   * would after a deploy, until `stopSchedules` or the session stops.
   * Replaces fires set before. Optional, with `stopSchedules`: a runner
   * without them can't run schedules, and the API answers 501.
   */
  startSchedules?(
    handle: StartedTestSessionHandle,
    fires: readonly TestScheduleFire[],
  ): Promise<void>

  /** Stops the fires `startSchedules` set; the session stays up. Idempotent. */
  stopSchedules?(handle: StartedTestSessionHandle): Promise<void>

  /**
   * Stops the worker and disposes the container/workspace. Idempotent, and
   * safe for a session that never finished starting.
   */
  stop(handle: TestSessionHandle): Promise<void>
}
