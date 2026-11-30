import type { ProcessLogEntry } from './types.js'
import type { ArtifactIR, ProjectFile, ValidationError, Result } from '@awaitstep/ir'
import type { RequirementSupport, RuntimeRequirement } from './requirements.js'
import type {
  GeneratedBundle,
  DeployResult,
  DeployRunOptions,
  ProviderConfig,
  WorkflowRunStatus,
  WorkflowRunDetail,
  LocalDevSession,
  LocalDevOptions,
  DeploymentConfigUiSchema,
  DeploymentConfigValidator,
  DeploymentConfigPreview,
  FunctionCallRequest,
  FunctionCallResult,
} from './types.js'

export interface CredentialsCheckResult {
  valid: boolean
  error?: string
}

/**
 * What a provider says about a set of credentials. `unknown` = the provider
 * couldn't be asked (outage, timeout); callers keep what they knew before.
 */
export interface CredentialsInspection {
  status: 'active' | 'invalid' | 'unknown'
  /** When the credentials stop working (ISO); null when they don't expire or it isn't known. */
  expiresAt: string | null
  /** Accounts the credentials reach (only when asked to list them); empty when not listed. */
  accounts: { id: string; name: string }[]
  /** Whether they reach the account the credentials name; null when none is named or it isn't known. */
  accountReachable: boolean | null
}

export interface InspectOptions {
  /** List the accounts the credentials reach (a picker needs them). Default false. */
  listAccounts?: boolean
  /** Ask whether the named account is reachable. Default true. */
  checkAccount?: boolean
  /**
   * When the main check refused the credentials and a fallback couldn't be
   * answered, read them as invalid rather than unknown — for checks that
   * gate a person's guesses, so an unanswerable fallback can't stand in for
   * a refusal. Default false.
   */
  settleRefusals?: boolean
  /**
   * What kind of credential this is. An OAuth access token is not an API
   * token: it has no `/user/tokens/verify`, so its health is read off the
   * account it can reach. Default `api-token`.
   */
  authKind?: 'api-token' | 'oauth'
  /** The stored expiry of an OAuth access token, echoed back in the result. */
  expiresAt?: string | null
  /** True when that expiry is already in the past; a refusal then may be a stale token, not a dead grant. */
  expired?: boolean
}

/**
 * The outcome of splitting a provider's annotated entry-handler source into
 * handler modules: the modules, plus whatever the annotations declared that
 * modules cannot carry (schedules, per-queue settings — provider-shaped)
 * and now belongs in the deployment config.
 */
export interface HandlerConversionResult {
  files: ProjectFile[]
  declarations: Record<string, unknown>
}

export type ProviderHandlerKind = 'fetch' | 'scheduled' | 'queue'

/**
 * What a provider can do, for shared UI that must not hardcode a provider's
 * nouns. A provider without `capabilities` is treated as fetch-only.
 */
export interface ProviderCapabilities {
  id: string
  label: string
  handlerKinds: readonly ProviderHandlerKind[]
  /** Regex source for a queue name; absent = the provider has no queues. */
  queueNamePattern?: string
  /** Import schemes the provider owns (`cloudflare:`), used by analysis. */
  importSchemes: readonly string[]
  bindingKinds: readonly string[]
  bindingKindLabels: Readonly<Record<string, string>>
  /** Deployment-config field that holds cron expressions, if schedules exist. */
  scheduleConfigKey?: string
}

/** Something changed on a run, as a watcher saw it: a reason to read the run again. */
export interface RunChange {
  /** The provider's own number for the event; later events have higher ones. 0 when it could not be read. */
  eventId: number
  /** True on the event that ends the run. Nothing follows it. */
  ended: boolean
}

/** The part of a WebSocket a run watcher uses. */
export interface WatchSocket {
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void
  addEventListener(type: 'close' | 'error', listener: () => void): void
  close(code?: number): void
}

/**
 * Opens a WebSocket the way the entry's runtime does, and resolves once it is
 * open. Rejects when the server refuses it or `signal` aborts first.
 */
export type SocketOpener = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<WatchSocket>

export interface WatchRunOptions {
  /** Aborting ends the watch and closes its socket. */
  signal: AbortSignal
  openSocket: SocketOpener
}

export interface WorkflowProvider {
  readonly name: string
  /** Optional capability descriptor; shared UI reads it instead of provider names. */
  readonly capabilities?: ProviderCapabilities

  /**
   * Binding kinds this provider can supply (KV, D1, R2, …). A workflow that
   * declares one the target does not list is refused before generation.
   */
  readonly supportedBindingKinds?: readonly string[]

  /**
   * Other providers whose nodes this one runs as its own: a provider built on
   * another's runtime takes the nodes written for it. A node stamped for one
   * of these, or whose definition lists one, is accepted as this provider's.
   */
  readonly nodeProviders?: readonly string[]

  /**
   * The provider tells the app itself when a run of its ends, so the
   * background sync does not ask about its runs. A run is still read on
   * demand (its page, {@link getRunDetail}). Its runs are recorded as
   * `running` when started, since no sync moves them out of `queued`.
   */
  readonly reportsRunEnds?: boolean

  /**
   * A run's steps are read from the provider each time they are shown
   * ({@link getRunDetail}) and never stored by the app. `keptFor` is one
   * sentence saying how long the provider keeps them, shown once they are
   * gone.
   */
  readonly liveSteps?: { keptFor: string }

  /**
   * Requirements this provider detects beyond the shared analyzer: inferred
   * bindings, derived service/workflow bindings. Unioned with
   * `collectRuntimeRequirements`.
   */
  requirements?(ir: ArtifactIR): RuntimeRequirement[]

  /**
   * Whether this provider can satisfy one requirement. Default: a
   * provider-scoped primitive must name this provider, and a binding kind
   * must appear in {@link supportedBindingKinds}.
   */
  supportsRequirement?(requirement: RuntimeRequirement): RequirementSupport

  readonly deploymentConfigSchema: DeploymentConfigValidator

  readonly deploymentConfigUiSchema?: DeploymentConfigUiSchema

  /**
   * The settings a deploy starts from. `kind` lets a provider default a
   * workflow and a function differently (a workflow's own URL is off: the
   * API runs it); absent, a workflow's.
   */
  getDefaultDeploymentConfig(kind?: 'workflow' | 'script'): unknown

  buildDeploymentConfigPreview(config: unknown): DeploymentConfigPreview

  /**
   * Validate either a workflow or a script IR. Implementers should dispatch
   * on `ir.kind` (treating absent `kind` as `'workflow'`).
   */
  validate(ir: ArtifactIR): Result<void, ValidationError[]>

  /** The deployed resource name for a workflow id, when the provider names it. */
  deploymentName?(workflowId: string): string

  /** Env names the provider uses internally and must not pass to user code. */
  isInternalEnvVar?(name: string): boolean

  /** Refuse a credential shape before a network check; absent = no local rule. */
  validateCredentials?(credentials: Record<string, string>): { field: string; error: string } | null

  verifyCredentials(config: ProviderConfig): Promise<CredentialsCheckResult>

  /**
   * Status, expiry and reachable accounts of raw credentials, before any
   * connection exists. Absent = the provider has no way to tell.
   */
  inspectCredentials?(
    credentials: Record<string, string>,
    options?: InspectOptions,
  ): Promise<CredentialsInspection>

  /**
   * Generate the deploy artifact for either a workflow or a script. Implementers
   * should dispatch on `ir.kind`.
   */
  generate(ir: ArtifactIR, config?: ProviderConfig): GeneratedBundle

  /**
   * Splits an annotated entry-handler source (the legacy trigger-code model)
   * into handler modules. Throws when the source does not parse. Absent =
   * the provider never had an annotation model.
   */
  convertHandlers?(source: string, target: 'workflow' | 'script'): HandlerConversionResult

  /**
   * Folds a conversion's declarations into a stored deployment config;
   * returns the same object when nothing changes.
   */
  applyHandlerDeclarations?(
    config: Record<string, unknown>,
    declarations: Record<string, unknown>,
  ): Record<string, unknown>

  /**
   * Deploys the bundle. Never throws: a failure, or a cancel through
   * `run.signal` / `run.beforeUpload`, comes back as the result.
   */
  deploy(
    bundle: GeneratedBundle,
    config: ProviderConfig,
    run?: DeployRunOptions,
  ): Promise<DeployResult>

  /**
   * Calls a deployment's URL from the server: a POST of the body there, for a
   * function's call or a workflow run through its own handler. The provider
   * decides which URLs it will call (a URL a user can set must not point the
   * server at an internal host); `fetcher` is the fetch the server may call
   * hosts a user named with (the entry's, which refuses private addresses).
   * Absent = no calling from here.
   */
  callFunction?(request: FunctionCallRequest, fetcher?: typeof fetch): Promise<FunctionCallResult>

  /** Whether `callFunction` would call this URL: the server's answer, sent to a page as a flag. */
  canCallUrl?(url: string): boolean

  /**
   * The URL a run or call from AwaitStep goes to: the deploy's recorded URL,
   * judged against the settings that deploy went out with (`deploySettings`,
   * its snapshot). Null when it isn't one to call — none, or one an older
   * deploy recorded that the settings don't give — and a workflow then runs
   * through the provider's API. Absent = the recorded URL, if `canCallUrl`.
   */
  runUrl?(recordedUrl: string | null, deploySettings: unknown): string | null

  getStatus(instanceId: string, config: ProviderConfig): Promise<WorkflowRunStatus>

  /**
   * Instance status plus per-step telemetry (labels, attempts, timing).
   * Step labels join back to nodes through the deploy's StepManifest.
   * Absent = provider reports run status only.
   */
  getRunDetail?(instanceId: string, config: ProviderConfig): Promise<WorkflowRunDetail>

  /**
   * Follows one run as the provider pushes its events: each item says the run
   * changed, not what changed (the caller reads it with {@link getRunDetail}).
   * The iteration ends after the event that ends the run, when `signal`
   * aborts, or when the provider closes the connection; it throws when the
   * connection is refused or breaks. Absent = the run can only be polled.
   */
  watchRun?(
    instanceId: string,
    config: ProviderConfig,
    options: WatchRunOptions,
  ): AsyncIterable<RunChange>

  /**
   * Pause, resume or terminate one run instance. Absent = the provider has no
   * run control beyond status. The route must not reach a provider SDK
   * directly for these.
   */
  controlRun?(
    action: 'pause' | 'resume' | 'terminate',
    input: { workflowName: string; instanceId: string; config: ProviderConfig },
  ): Promise<void>

  /**
   * Starts a run directly, through the provider's API. `options.instanceId`
   * names its instance; one the provider already has throws
   * `InstanceExistsError`.
   */
  trigger(
    deploymentId: string,
    params: unknown,
    config: ProviderConfig,
    options?: { instanceId?: string },
  ): Promise<{ instanceId: string }>

  /**
   * Sends an event to a run's instance through the provider's API: a wait for
   * an event of that `type` takes its onEvent path. An unknown instance throws
   * `RunGoneError`. Absent = events can only be sent from the worker.
   */
  sendEvent?(input: {
    instanceId: string
    type: string
    payload: unknown
    config: ProviderConfig
  }): Promise<void>

  /** Whether the provider has an instance by that id. Absent = it can't be asked. */
  hasInstance?(instanceId: string, config: ProviderConfig): Promise<boolean>

  destroy(
    deploymentId: string,
    config: ProviderConfig,
  ): Promise<{ success: boolean; error?: string }>
}

export interface LocalDevProvider {
  startLocalDev(bundle: GeneratedBundle, options: LocalDevOptions): Promise<LocalDevSession>
  stopLocalDev(): Promise<void>
  triggerLocalDev(body: unknown): Promise<{ status: number; data: unknown }>
  localDevInstance(instanceId: string): Promise<{ status: number; data: unknown }>
  readLocalDevLogs(since?: number): Promise<ProcessLogEntry[]>
}

export function supportsLocalDev(
  provider: WorkflowProvider,
): provider is WorkflowProvider & LocalDevProvider {
  return (
    'startLocalDev' in provider &&
    typeof (provider as unknown as LocalDevProvider).startLocalDev === 'function'
  )
}
