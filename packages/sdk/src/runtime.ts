/**
 * AwaitStep workflow primitives — the authoring surface for a workflow or a
 * function.
 *
 * This module is deliberately provider-agnostic and dependency-free: it is
 * copied verbatim into every generated bundle as `awaitstep/runtime.ts` and
 * imported through `#awaitstep/runtime`. Provider behaviour arrives through a
 * {@link WorkflowHost}, one small adapter per runtime (Cloudflare Workflows
 * today; Inngest and Temporal are the next ones).
 */

/** A duration in milliseconds, or a runtime-readable string such as `"10 seconds"`. */
export type Duration = number | string

/** Backoff algorithm between retry attempts. */
export type RetryBackoff = 'constant' | 'linear' | 'exponential'

/** Retry policy for one durable step. */
export interface RetryConfig {
  /** Retries after the first attempt — `limit + 1` attempts in all, as Cloudflare reads it. */
  limit: number
  /** Delay between attempts. */
  delay: Duration
  /** Backoff algorithm between attempts. */
  backoff?: RetryBackoff
}

/** Durability settings for one durable step. */
export interface StepConfig {
  retries?: RetryConfig
  /** Per-attempt timeout. */
  timeout?: Duration
}

/** Per-attempt context passed to a step callback. */
export interface StepAttempt {
  /** Current attempt number, starting at 1. */
  attempt: number
}

/**
 * A value whose shape AwaitStep cannot know: a trigger's payload, an HTTP
 * reply, a waited event, a call's answer. `any`, not `unknown`, as
 * `Response.json()` is: generated code reads fields of these with no type
 * argument, and under `unknown` every such read is an error in a file nobody
 * can edit. Pass a type argument where there is one to check against.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the point of the type, as said above
export type Untyped = any

/** The event a workflow run was started with. */
export interface WorkflowEvent<T = Untyped> {
  /** Trigger payload. */
  readonly payload: T
  /** When the run was created. */
  readonly timestamp: Date
  /** Unique identifier of this run. */
  readonly instanceId: string
}

/** Options for {@link WorkflowContext.waitForEvent}. */
export interface WaitForEventOptions {
  /** Event type to wait for. */
  readonly type: string
  /** How long to wait before the step fails. */
  readonly timeout?: Duration
  /** Provider-specific match expression, where the runtime supports one. */
  readonly match?: string
}

/** A durable step's body: it receives the current attempt. */
export type StepCallback<T> = (ctx: StepAttempt) => T | Promise<T>

/**
 * A call to another deployed workflow: one picked on AwaitStep by its id, or
 * one on the provider by its name. `params` carries provider-scoped settings
 * under a provider key, for example `{ cf: { binding: "ONBOARDING" } }`; a
 * provider reads only its own.
 */
export interface WorkflowCallOptions {
  /** The AwaitStep workflow's id, or on Cloudflare the workflow's name. */
  readonly workflow: string
  /** The class an outside Worker exports, when `params.cf` doesn't say. */
  readonly exportName?: string
  readonly input?: unknown
  readonly waitForCompletion?: boolean
  readonly timeout?: Duration
  readonly params?: Record<string, unknown>
}

/** A call to another deployed function/script. `params` is provider-scoped. */
export interface ScriptCallOptions {
  /** The AwaitStep function's id, or on Cloudflare the Worker's name. */
  readonly script: string
  readonly method?: string
  /** The path the function sees (`/contacts`), or a full URL. */
  readonly url?: string
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly params?: Record<string, unknown>
}

/**
 * One HTTP request, as an HTTP node's config describes it. `body` is sent
 * as-is when it is a string and JSON-encoded with a `Content-Type` otherwise,
 * so both a literal JSON body and a pre-serialized one go out unchanged.
 */
export interface HttpRequestOptions {
  readonly method?: string
  readonly url: string
  readonly queryParams?: Record<string, string>
  readonly headers?: Record<string, string>
  readonly body?: unknown
}

/** How much of a failed reply's body an {@link HttpError} keeps. */
export const HTTP_ERROR_BODY_LIMIT = 4096
/** How much of it the error's message quotes. */
const HTTP_ERROR_MESSAGE_BODY = 200

/**
 * A request that failed: no reply came (`status` 0, a DNS or connection
 * error) or the reply was not 2xx. Its message names the request and what came
 * back, so a run page or a function's error answer reads on its own; a
 * Try/Catch around the node reads the fields from `inputs.error`.
 */
export class HttpError extends Error {
  override readonly name = 'HttpError'
  constructor(
    readonly method: string,
    readonly url: string,
    /** The reply's status; 0 when there was no reply. */
    readonly status: number,
    readonly statusText: string,
    /** The reply's body as text, cut at {@link HTTP_ERROR_BODY_LIMIT}. */
    readonly body: string,
    message: string,
  ) {
    super(message)
  }
}

/**
 * Performs one HTTP request. A 2xx reply comes back parsed when it says it is
 * JSON, as text otherwise, and as `null` when it is empty; anything else — a
 * non-2xx reply, or no reply at all — throws an {@link HttpError}. It holds no
 * state and is not durable on its own — wrap it in a step to get retries, a
 * timeout and (in a workflow) persistence.
 */
export async function httpRequest<T = Untyped>(options: HttpRequestOptions): Promise<T> {
  const url = new URL(options.url)
  for (const [key, value] of Object.entries(options.queryParams ?? {})) {
    url.searchParams.set(key, value)
  }
  const headers: Record<string, string> = { ...(options.headers ?? {}) }
  const method = options.method ?? 'GET'
  const init: { method: string; headers?: Record<string, string>; body?: string } = { method }
  if (options.body !== undefined && options.body !== null) {
    if (typeof options.body === 'string') {
      init.body = options.body
    } else {
      init.body = JSON.stringify(options.body)
      if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json'
      }
    }
  }
  if (Object.keys(headers).length > 0) init.headers = headers
  const target = url.toString()

  let response: Response
  try {
    response = await fetch(target, init)
  } catch (error) {
    const cause = error instanceof Error ? error.message : String(error)
    throw new HttpError(method, target, 0, '', '', `${method} ${target} failed: ${cause}`)
  }
  const text = await response.text()
  if (!response.ok) throw httpReplyError(method, target, response, text)
  if (text === '') return null as T
  if (!isJsonType(response.headers.get('content-type'))) return text as T
  try {
    return JSON.parse(text) as T
  } catch {
    // It said JSON and wasn't: the text is still the answer.
    return text as T
  }
}

/**
 * The error a reply that isn't 2xx becomes, for {@link httpRequest} and for a
 * provider's call to another deployed function: the status, and the head of
 * what the reply said, are in the message, which is all some runtimes keep of
 * an error across a step. `subject` is what the message says answered; the
 * request's method and URL by default.
 */
export function httpReplyError(
  method: string,
  url: string,
  reply: { readonly status: number; readonly statusText: string },
  text: string,
  subject = `${method} ${url}`,
): HttpError {
  const status = `${reply.status}${reply.statusText ? ` ${reply.statusText}` : ''}`
  const said = text.trim().slice(0, HTTP_ERROR_MESSAGE_BODY)
  return new HttpError(
    method,
    url,
    reply.status,
    reply.statusText,
    text.slice(0, HTTP_ERROR_BODY_LIMIT),
    `${subject} answered ${status}${said ? `: ${said}` : ''}`,
  )
}

function isJsonType(contentType: string | null): boolean {
  const type = contentType?.split(';')[0]?.trim().toLowerCase() ?? ''
  return type === 'application/json' || type.endsWith('+json')
}

/** The handle of a started workflow instance. */
export interface WorkflowInstance {
  readonly instanceId: string
}

/**
 * A workflow instance looked up by id ({@link PlatformHost.getInstance}): its
 * status, and a way to send it an event. Provider-neutral — no platform type
 * reaches the code holding it.
 */
export interface WorkflowInstanceHandle {
  readonly instanceId: string
  status(): Promise<WorkflowStatus>
  /**
   * Sends an event to the instance. A wait for an event of this `type` takes
   * its `onEvent` path; its value is the event, with `payload` as sent.
   */
  sendEvent(type: string, payload?: unknown): Promise<void>
}

/** No workflow instance by that id: {@link sendInstanceEvent} found nothing to send to. */
export class InstanceNotFoundError extends Error {
  override readonly name = 'InstanceNotFoundError'
  constructor(readonly instanceId: string) {
    super(`No workflow instance "${instanceId}"`)
  }
}

/**
 * Sends an event to an instance: looks it up with `getInstance`, then calls
 * its {@link WorkflowInstanceHandle.sendEvent}. Throws
 * {@link InstanceNotFoundError} when there is none, and a `TypeError` for an
 * empty id or type before anything is asked of the platform.
 */
export async function sendInstanceEvent(
  getInstance: (instanceId: string) => Promise<WorkflowInstanceHandle | null>,
  instanceId: string,
  type: string,
  payload?: unknown,
): Promise<void> {
  if (typeof instanceId !== 'string' || instanceId.trim() === '') {
    throw new TypeError('An event needs the id of the instance to send it to')
  }
  if (typeof type !== 'string' || type.trim() === '') {
    throw new TypeError('An event needs a type: the event type its wait is for')
  }
  const instance = await getInstance(instanceId)
  if (!instance) throw new InstanceNotFoundError(instanceId)
  await instance.sendEvent(type, payload)
}
/** One provider status reading for a workflow instance. */
export interface WorkflowStatus {
  /** Provider status word (`running`, `complete`, `errored`, …). */
  readonly status: string
  readonly output?: Untyped
  readonly error?: { readonly message?: string }
}

/**
 * The cross-artifact half of a provider adapter: start another workflow, read
 * its status, or call another deployed function. A generated workflow reaches
 * these through `flow`; a provider bootstrap implements them over its own
 * primitives.
 */
export interface PlatformHost {
  startWorkflow(options: WorkflowCallOptions): Promise<WorkflowInstance>
  workflowStatus(instanceId: string, options: WorkflowCallOptions): Promise<WorkflowStatus>
  /** The instance of `options.workflow` by that id, or null when there is none. */
  getInstance(
    instanceId: string,
    options: WorkflowCallOptions,
  ): Promise<WorkflowInstanceHandle | null>
  callScript(options: ScriptCallOptions): Promise<unknown>
}

/**
 * The authoring context a workflow's `run` receives.
 *
 * - `env` and `event` are the run's environment and trigger event.
 * - `step` is the only durable unit: state written inside it is persisted and
 *   the callback is retried according to its config.
 * - `sleep`, `sleepUntil` and `waitForEvent` are durable waits, not timers.
 * - `startWorkflow`, `workflowStatus`, `getInstance`, `sendEvent` and
 *   `callScript` are provider calls to other deployed artifacts; the provider
 *   adapter supplies them.
 */
export interface WorkflowContext<Env = Record<string, unknown>, Payload = Untyped> {
  readonly env: Env
  readonly event: WorkflowEvent<Payload>
  step<T>(name: string, fn: StepCallback<T>): Promise<T>
  step<T>(name: string, config: StepConfig, fn: StepCallback<T>): Promise<T>
  sleep(name: string, duration: Duration): Promise<void>
  sleepUntil(name: string, at: Date | number | string): Promise<void>
  waitForEvent<T = Untyped>(name: string, options: WaitForEventOptions): Promise<T>
  http<T = Untyped>(options: HttpRequestOptions): Promise<T>
  startWorkflow(options: WorkflowCallOptions): Promise<WorkflowInstance>
  workflowStatus(instanceId: string, options: WorkflowCallOptions): Promise<WorkflowStatus>
  /**
   * Waits for an instance this run started to end, and gives its output. Its status is read in a
   * step; between reads the run sleeps, 5 seconds at first and twice as long each time, up to a
   * longest gap that keeps a wait to about 500 reads. Fails, in a step named `<name> [failed]`,
   * when the instance fails, or once `options.timeout` (5 minutes when unset) has passed since
   * the first read. Each read keeps the time it was made, so a replay decides the same way.
   */
  awaitWorkflow(name: string, instanceId: string, options: WorkflowCallOptions): Promise<Untyped>
  /**
   * An instance of another workflow by id, or null when there is none. The
   * workflow must be bound where this runs: on Cloudflare, a Call Workflow
   * node to it binds it, and `options` must name it as that node does —
   * `exportName` set to the node's workflow class name (or
   * `params.cf.binding`). Inline code runs again on every replay, so wrap a
   * call that changes something (`sendEvent`) in `step`.
   */
  getInstance(
    instanceId: string,
    options: WorkflowCallOptions,
  ): Promise<WorkflowInstanceHandle | null>
  /**
   * Sends an event to an instance of another workflow: {@link getInstance},
   * then its `sendEvent`. Throws {@link InstanceNotFoundError} when there is none.
   */
  sendEvent(
    instanceId: string,
    event: { type: string; payload?: unknown },
    options: WorkflowCallOptions,
  ): Promise<void>
  callScript(options: ScriptCallOptions): Promise<Untyped>
  /**
   * Notes where a stretch of the run's own code that is not a step (an inline
   * node) begins and ends, so the run's page can show it. Generated code calls
   * it. Nothing about it is durable, and it never throws.
   */
  mark(name: string, what: InlineMark): void
  /**
   * Runs `fn` as the inline node `name`, noting its start and its end or its
   * failure. Not a step: `fn` runs again on every replay.
   */
  inline<T>(name: string, fn: () => T | Promise<T>): Promise<T>
  /**
   * Runs `fn` as the block `name`: a loop or parallel whose steps, sleeps and
   * waits run as steps of their own, never inside another step. Notes the
   * block's start and its end or failure so the run's page can show it once.
   * Not a step: `fn` runs again on every replay, its steps answered from
   * their records.
   */
  block<T>(name: string, fn: () => Promise<T>): Promise<T>
}

/** One generated workflow. */
export interface WorkflowDefinition<Env = Record<string, unknown>, Payload = Untyped> {
  /**
   * Stable identity: the provider's workflow name and the deploy's class name.
   * Keep it stable across renames — it is how a provider recognises the
   * workflow.
   */
  readonly id: string
  /** The durable body. */
  readonly run: (flow: WorkflowContext<Env, Payload>) => Promise<unknown>
}

/** The two ends of an inline node's code, as {@link WorkflowContext.mark} is told of them. */
export type InlineMark = 'start' | 'end'

/**
 * The provider half of the contract: what a runtime has to be able to do.
 * One small adapter implements it per provider.
 */
export interface WorkflowHost extends PlatformHost {
  /**
   * Notes that code of the run's body that is not a step (an inline node) began, ended or threw. Optional:
   * a host that keeps no account of a run's steps has nothing to note. It must never throw.
   */
  mark?(name: string, what: InlineMark | 'failed', error?: unknown): void
  /**
   * Notes that a block (a loop or parallel run as plain code around its own
   * steps) began, ended or threw. Optional, like {@link mark}, and must never throw.
   */
  markBlock?(name: string, what: InlineMark | 'failed', error?: unknown): void
  do<T>(name: string, config: StepConfig | undefined, fn: StepCallback<T>): Promise<T>
  sleep(name: string, duration: Duration): Promise<void>
  sleepUntil(name: string, at: Date | number): Promise<void>
  waitForEvent<T>(name: string, options: WaitForEventOptions): Promise<T>
}

/** What {@link createWorkflowContext} needs from a provider bootstrap. */
export interface WorkflowContextInput<Env, Payload> {
  env: Env
  event: WorkflowEvent<Payload>
  /**
   * The provider adapter. Omit it for a context that only makes HTTP calls:
   * `http` needs no host, and every other primitive says so when called.
   */
  host?: WorkflowHost
}

/**
 * Builds the authoring context a workflow's `run` receives. Provider
 * bootstraps call this with their host; generated workflow code never does.
 */
export function createWorkflowContext<Env, Payload>(
  input: WorkflowContextInput<Env, Payload>,
): WorkflowContext<Env, Payload> {
  const { env, event, host } = input
  const requireHost = (primitive: string, name: string): WorkflowHost => {
    if (!host) {
      throw new Error(
        `Step "${name}": ${primitive} needs a workflow host, and this context has none`,
      )
    }
    return host
  }
  const step = (async (
    name: string,
    configOrCallback: StepConfig | StepCallback<unknown>,
    maybeCallback?: StepCallback<unknown>,
  ): Promise<unknown> => {
    const config = typeof configOrCallback === 'function' ? undefined : configOrCallback
    const callback = typeof configOrCallback === 'function' ? configOrCallback : maybeCallback
    if (typeof callback !== 'function') {
      throw new TypeError(`Workflow step "${name}" was called without a callback`)
    }
    return requireHost('step', name).do(name, config, callback)
  }) as WorkflowContext<Env, Payload>['step']

  const mark = (name: string, what: InlineMark | 'failed', error?: unknown): void => {
    try {
      host?.mark?.(name, what, error)
    } catch {
      // A run never fails over what is noted about it.
    }
  }

  const markBlock = (name: string, what: InlineMark | 'failed', error?: unknown): void => {
    try {
      host?.markBlock?.(name, what, error)
    } catch {
      // A run never fails over what is noted about it.
    }
  }

  return {
    env,
    event,
    step,
    mark,
    async block(name, fn) {
      markBlock(name, 'start')
      try {
        const out = await fn()
        markBlock(name, 'end')
        return out
      } catch (err) {
        markBlock(name, 'failed', err)
        throw err
      }
    },
    async inline(name, fn) {
      mark(name, 'start')
      try {
        const out = await fn()
        mark(name, 'end')
        return out
      } catch (err) {
        mark(name, 'failed', err)
        throw err
      }
    },
    sleep: (name, duration) => requireHost('sleep', name).sleep(name, duration),
    sleepUntil: async (name, at) =>
      requireHost('sleepUntil', name).sleepUntil(name, toDate(name, at)),
    waitForEvent: (name, options) => requireHost('waitForEvent', name).waitForEvent(name, options),
    http: <T>(options: HttpRequestOptions) => httpRequest<T>(options),
    startWorkflow: (options) =>
      requireHost('startWorkflow', options.workflow).startWorkflow(options),
    workflowStatus: (instanceId, options) =>
      requireHost('workflowStatus', options.workflow).workflowStatus(instanceId, options),
    awaitWorkflow: (name, instanceId, options) =>
      awaitInstance(requireHost('awaitWorkflow', name), name, instanceId, options),
    getInstance: (instanceId, options) =>
      requireHost('getInstance', options.workflow).getInstance(instanceId, options),
    sendEvent: (instanceId, { type, payload }, options) =>
      sendInstanceEvent(
        (id) => requireHost('sendEvent', options.workflow).getInstance(id, options),
        instanceId,
        type,
        payload,
      ),
    callScript: (options) => requireHost('callScript', options.script).callScript(options),
  }
}

/** How long a Call Workflow waits when its node sets no time. */
export const DEFAULT_CALL_TIMEOUT = '5 minutes'
/** The first gap between two reads of a called instance's status; each next one is twice as long. */
const FIRST_READ_GAP_MS = 5_000
/** The longest gap, unless the wait is so long it would read more than {@link MOST_READS} times. */
const LONGEST_READ_GAP_MS = 5 * 60_000
const MOST_READS = 500
/** Reading a status may fail for a moment (the platform, the network): read again a few times. */
const READ_CONFIG: StepConfig = {
  retries: { limit: 5, delay: '5 seconds', backoff: 'exponential' },
}
/** The step a wait fails in: its failure is decided, so trying again changes nothing. */
const NO_RETRY: StepConfig = { retries: { limit: 0, delay: 0 } }
const ENDED_WELL = new Set(['complete', 'succeeded'])
const ENDED_BADLY = new Set(['errored', 'failed', 'terminated', 'cancelled'])

/** {@link WorkflowContext.awaitWorkflow}: read, sleep, read again, until it ends or time is up. */
async function awaitInstance(
  host: WorkflowHost,
  name: string,
  instanceId: string,
  options: WorkflowCallOptions,
): Promise<Untyped> {
  const timeout = options.timeout ?? DEFAULT_CALL_TIMEOUT
  const limit = durationMs(name, timeout)
  const longest = Math.max(LONGEST_READ_GAP_MS, Math.ceil(limit / MOST_READS))
  let deadline: number | undefined
  for (let read = 1; ; read++) {
    // The time is read with the status, in the step, so a replay decides the same way.
    const seen = await host.do(`${name} [check ${read}]`, READ_CONFIG, async () => {
      const status = await host.workflowStatus(instanceId, options)
      return { status: status.status, output: status.output, error: status.error?.message, at: Date.now() } // prettier-ignore
    })
    // Counted from the first check, which a replay reads back: no step of its own.
    deadline ??= seen.at + limit
    if (ENDED_WELL.has(seen.status)) return seen.output
    const failure = ENDED_BADLY.has(seen.status)
      ? (seen.error ?? `The workflow it called ended as ${seen.status}`)
      : seen.at >= deadline
        ? `Gave up after ${typeof timeout === 'number' ? `${timeout} ms` : timeout}: the workflow it called is still ${seen.status}`
        : undefined
    // Failed in a step of the node's own, so the run's page shows this node as where it stopped.
    if (failure !== undefined) {
      await host.do(`${name} [failed]`, NO_RETRY, async () => {
        throw new Error(failure)
      })
    }
    const gap = FIRST_READ_GAP_MS * 2 ** Math.min(read - 1, 20)
    await host.sleep(`${name} [wait ${read}]`, Math.min(gap, longest, deadline - seen.at))
  }
}

function toDate(name: string, at: Date | number | string): Date | number {
  if (typeof at !== 'string') return at
  const parsed = new Date(at)
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError(`Workflow sleep "${name}" has an invalid date: "${at}"`)
  }
  return parsed
}

/**
 * Whether a rejection is a wait timeout. Cloudflare keeps the error name
 * locally but serializes it into the message across the runtime boundary, so
 * every form is recognised: the name, a message carrying it, and the plain
 * "Execution timed out after 30000ms" a run's step history shows.
 */
export function isWorkflowTimeoutError(error: unknown): boolean {
  const matches = (name: unknown, message: unknown): boolean =>
    name === 'WorkflowTimeoutError' ||
    (typeof message === 'string' &&
      (message.includes('WorkflowTimeoutError') || /execution timed out after/i.test(message)))
  if (error instanceof Error) return matches(error.name, error.message)
  if (typeof error !== 'object' || error === null) return false
  const { name, message } = error as { name?: unknown; message?: unknown }
  return matches(name, message)
}

/**
 * Waits for an event and turns a timeout into that sentinel instead of a
 * rejection, so a graph can take its on-timeout path. Only a timeout is
 * handled; every other error rejects as it came. The try/catch lives here
 * rather than around the await in generated code, which keeps the wait a
 * plain `const` with no binding outside it.
 */
export async function waitForEventOrTimeout<T = Untyped>(
  flow: Pick<WorkflowContext, 'waitForEvent'>,
  name: string,
  options: WaitForEventOptions,
): Promise<T | symbol> {
  try {
    return await flow.waitForEvent<T>(name, options)
  } catch (error) {
    if (!isWorkflowTimeoutError(error)) throw error
    return Symbol('timeout')
  }
}

/**
 * Hands a step module its context unchanged. Generated code calls step
 * modules through it so a module may declare only what it reads, e.g.
 * `({ inputs }: { inputs: Input })`: TypeScript rejects extra properties on
 * an object literal passed straight in, not on a value passed through. A
 * parameter the context can't satisfy is still an error.
 */
export function stepArgs<T>(args: T): T {
  return args
}

/**
 * The in-request half of the contract, for a function: a `fetch` handler has
 * no durable runtime, so a step's body runs right here. The host still gives
 * the body what a step has — `ctx.attempt`, the node's retries (delay and
 * backoff between attempts) and its per-attempt timeout — but nothing is
 * persisted, and nothing retries unless the node asks: a request cannot
 * wait minutes the way a durable step can. Attempts are capped at
 * {@link INLINE_MAX_ATTEMPTS} and every wait — a backoff pause, a timeout —
 * at {@link INLINE_MAX_WAIT_MS}, so no node setting can hold a request for
 * long or burn its CPU in a retry loop. A timed-out attempt is abandoned,
 * not aborted: with retries, the next attempt may run while it still does.
 * The durable waits (`sleep`, `sleepUntil`, `waitForEvent`) reject;
 * validation keeps those nodes out of a function, this covers a hand-written
 * call.
 */
export function createInlineHost(platform?: PlatformHost): WorkflowHost {
  return {
    startWorkflow(options: WorkflowCallOptions): Promise<WorkflowInstance> {
      if (platform) return platform.startWorkflow(options)
      return Promise.reject(notInFunction('startWorkflow', options.workflow))
    },
    workflowStatus(instanceId: string, options: WorkflowCallOptions): Promise<WorkflowStatus> {
      if (platform) return platform.workflowStatus(instanceId, options)
      return Promise.reject(notInFunction('workflowStatus', options.workflow))
    },
    getInstance(
      instanceId: string,
      options: WorkflowCallOptions,
    ): Promise<WorkflowInstanceHandle | null> {
      if (platform) return platform.getInstance(instanceId, options)
      return Promise.reject(notInFunction('getInstance', options.workflow))
    },
    callScript(options: ScriptCallOptions): Promise<unknown> {
      if (platform) return platform.callScript(options)
      return Promise.reject(notInFunction('callScript', options.script))
    },
    async do<T>(name: string, config: StepConfig | undefined, fn: StepCallback<T>): Promise<T> {
      // `limit` counts retries, as on Cloudflare: `limit + 1` attempts in all,
      // capped — a request is not the place for a long campaign.
      const retries = config?.retries
      const attempts = Math.min(
        INLINE_MAX_ATTEMPTS,
        1 + Math.max(0, Math.floor(retries?.limit ?? 0)),
      )
      // Both durations are read before the first attempt, so a setting the
      // host cannot read is the error — not the body's first failure.
      const timeout =
        config?.timeout === undefined
          ? undefined
          : Math.min(INLINE_MAX_WAIT_MS, durationMs(name, config.timeout))
      const delay = retries === undefined ? 0 : durationMs(name, retries.delay)
      for (let attempt = 1; ; attempt++) {
        try {
          return await withTimeout(name, timeout, () => fn({ attempt }))
        } catch (err) {
          if (attempt >= attempts || retries === undefined) throw err
          await pause(Math.min(INLINE_MAX_WAIT_MS, backoffMs(delay, retries.backoff, attempt)))
        }
      }
    },
    sleep(name: string): Promise<void> {
      return Promise.reject(notInFunction('sleep', name))
    },
    sleepUntil(name: string): Promise<void> {
      return Promise.reject(notInFunction('sleepUntil', name))
    },
    waitForEvent<T>(name: string): Promise<T> {
      return Promise.reject(notInFunction('waitForEvent', name))
    },
  }
}

/** The most attempts an in-request step makes, whatever its `retries.limit`. */
export const INLINE_MAX_ATTEMPTS = 10
/** The longest an in-request step waits for one backoff pause or one attempt. */
export const INLINE_MAX_WAIT_MS = 30_000

function notInFunction(primitive: string, name: string): Error {
  return new Error(
    `Step "${name}": ${primitive} is not available in a function — it needs a workflow's durable runtime`,
  )
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function withTimeout<T>(
  name: string,
  ms: number | undefined,
  run: () => T | Promise<T>,
): Promise<T> {
  if (ms === undefined) return await run()
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Step "${name}" timed out after ${ms} ms`)), ms)
  })
  try {
    return await Promise.race([Promise.resolve().then(run), expired])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** The wait before the next attempt, once attempt `attempt` has failed. */
function backoffMs(base: number, backoff: RetryBackoff | undefined, attempt: number): number {
  switch (backoff) {
    case 'linear':
      return base * attempt
    case 'exponential':
      return base * 2 ** (attempt - 1)
    default:
      return base
  }
}

const DURATION =
  /^\s*(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|secs?|seconds?|m|mins?|minutes?|h|hours?|d|days?|w|weeks?)\s*$/i
const UNIT_MS: Record<string, number> = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
}

/**
 * A duration as the step config spells it (`"10 seconds"`, `500`), in
 * milliseconds; a number is milliseconds already. Null for one that can't be
 * read (a negative or non-finite number, text in no known unit).
 */
export function durationToMs(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null
  if (typeof value !== 'string') return null
  const match = DURATION.exec(value)
  if (!match) return null
  const unit = match[2]!.toLowerCase()
  const key = unit.startsWith('m') && (unit === 'ms' || unit.startsWith('milli')) ? 'ms' : unit[0]!
  return Number(match[1]) * UNIT_MS[key]!
}

function durationMs(name: string, value: Duration): number {
  const ms = durationToMs(value)
  if (ms !== null) return ms
  throw new TypeError(
    typeof value === 'number'
      ? `Step "${name}": invalid duration ${value}`
      : `Step "${name}": unrecognised duration "${value}"`,
  )
}

/**
 * Declares a workflow. Identity at the moment — it exists so the authoring
 * surface has one entry point to type, generate, and later read IR from.
 */
export function defineWorkflow<Env = Record<string, unknown>, Payload = Untyped>(
  definition: WorkflowDefinition<Env, Payload>,
): WorkflowDefinition<Env, Payload> {
  return definition
}

/** The execution context every handler receives: work kept alive past the handler's return. */
export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void
}

/** Context for a function's `fetch` handler. */
export interface FetchContext<Env = Record<string, unknown>> {
  readonly request: Request
  readonly env: Env
  readonly execution: ExecutionContextLike
}

/** One message in a queue batch, reduced to what a portable handler may rely on. */
export interface QueueMessage {
  readonly id: string
  readonly body: unknown
}

/** One batch delivered to a function's `queue` handler. */
export interface QueueBatch {
  readonly queue: string
  readonly messages: readonly QueueMessage[]
}

/** Context for a function's `queue` handler. */
export interface QueueContext<Env = Record<string, unknown>> {
  readonly batch: QueueBatch
  readonly env: Env
  readonly execution: ExecutionContextLike
}

/** Context for a function's `scheduled` handler. */
export interface ScheduledContext<Env = Record<string, unknown>> {
  readonly cron: string
  readonly scheduledTime: number
  /** The params the schedule that fired was given in the deploy settings, if any. */
  readonly params?: unknown
  readonly env: Env
  readonly execution: ExecutionContextLike
}

export type FetchHandler<Env = Record<string, unknown>> = (
  ctx: FetchContext<Env>,
) => Response | Promise<Response>
export type QueueHandler<Env = Record<string, unknown>> = (
  ctx: QueueContext<Env>,
) => void | Promise<void>
/** What it returns is ignored by the platform and shown in a test session's Output. */
export type ScheduledHandler<Env = Record<string, unknown>> = (
  ctx: ScheduledContext<Env>,
) => unknown

/** One generated function: a plain worker with request/queue/schedule handlers. */
export interface FunctionDefinition<Env = Record<string, unknown>> {
  readonly id: string
  readonly fetch?: FetchHandler<Env>
  readonly queue?: QueueHandler<Env>
  readonly scheduled?: ScheduledHandler<Env>
}

/** Declares a function. Identity at the moment, like {@link defineWorkflow}. */
export function defineFunction<Env = Record<string, unknown>>(
  definition: FunctionDefinition<Env>,
): FunctionDefinition<Env> {
  return definition
}
