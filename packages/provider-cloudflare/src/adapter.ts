import {
  DEFAULT_DEPLOY_LOGGING,
  hasHandlerModules,
  isProjectCodePath,
  projectHandlerModules,
  REPORT_TOKEN_VAR,
  validateArtifact,
} from '@awaitstep/ir'
import type {
  ArtifactIR,
  DeployLogging,
  ProjectHandlerModules,
  ScriptIR,
  WorkflowIR,
  ValidationError,
  Result,
} from '@awaitstep/ir'
import {
  handlerModulesFromTriggerCode,
  scheduleProblem,
  withConversionSettings,
  type HandlerConversion,
} from './codegen/handler-modules.js'
import { configSchedules, scheduleCrons, schedulesProblem } from './codegen/schedules.js'
import type {
  BindingProfile,
  EnvBinding,
  GeneratedFile,
  FunctionCallRequest,
  RunFlushRequest,
  FunctionCallResult,
  HandlerConversionResult,
  ResolvedCallTargets,
} from '@awaitstep/codegen'
import { InstanceExistsError } from '@awaitstep/codegen'
import { callFunction, isCallableUrl } from './call-function.js'
import { flushRun } from './run-flush.js'
import { deployedWorkerUrl, routeRoots } from './deploy/worker-url.js'
import { compileBundle } from './compile-bundle.js'
import {
  CLOUDFLARE_PRIMITIVES_IMPORT,
  cloudflarePrimitivesModuleFile,
} from './codegen/runtime-module.js'
import {
  bindingEnvClashes,
  cloudflareEnvBindings,
  isReservedBindingName,
  withoutGuessedVariables,
} from './binding-env.js'
import { generateScriptBundle, generateWorkflowBundle } from './codegen/generate.js'
import {
  describeProvider,
  importSpecifiers,
  providerFromSpecifier,
  RunGoneError,
  withoutComments,
} from '@awaitstep/codegen'
import type {
  WorkflowProvider,
  LocalDevProvider,
  CredentialsCheckResult,
  CredentialsInspection,
  InspectOptions,
  GeneratedBundle,
  DeployResult,
  DeployRunOptions,
  ProviderConfig,
  LocalDevSession,
  LocalDevOptions,
  ProcessLogEntry,
  TemplateResolver,
  RuntimeRequirement,
  DeploymentConfigUiSchema,
} from '@awaitstep/codegen'
import { splitEnvVars } from './env.js'
import type { WranglerDeployer } from './deploy/deployer.js'
import {
  LOCAL_DEV_PORT,
  isPortListening,
  readLogs,
  startLocalDev,
  stopLocalDev,
} from './local-dev.js'
import { workerName, sanitizedWorkflowName, cloudflareWorkflowName } from './naming.js'
import { CloudflareAPI } from './api.js'
import { CloudflareApiError, goneFrom } from './api-error.js'
import { detachDroppedQueueConsumers, detachedQueueNote } from './queue-consumers.js'
import { checkCloudflareToken } from './token-check.js'
import { canDeployWithCredentials } from './oauth.js'
import { WRANGLER_BASE_CONFIG, defaultCompatibilityDate } from './wrangler-config.js'
import {
  detectBindings,
  selfFedQueues,
  selfFedQueueWarning,
  validateBindingDeclarations,
  validateCallBindings,
  type BindingRequirement,
} from './codegen/bindings.js'
import { getSubWorkflowBindings } from './codegen/generators/sub-workflow.js'
import { getSubScriptBindings } from './codegen/generators/sub-script.js'
import { parseAnnotations } from './codegen/parse-annotations.js'
import { cloudflareWranglerOverrides, extractCloudflareSource } from './codegen/provider-profile.js'
import { resolveRetention } from './codegen/retention.js'
import {
  cloudflareDefaultDeploymentConfig,
  cloudflareDeploymentConfigSchema,
  cloudflareDeploymentConfigSchemaFor,
  cloudflareDeploymentConfigUiSchema,
  cloudflareDeploymentConfigUiSchemaFor,
  isObservabilityDefault,
  observabilityFor,
  WORKFLOW_DEFAULT_ACCESS,
  type CloudflareDeploymentConfig,
} from './config-schema.js'

interface CloudflareOptions {
  workflowId: string
  dependencies?: Record<string, string>
}

/** What a deploy reads from the options: the id names the Worker and its Workflow, so no display name. */
function extractOptions(config: ProviderConfig): CloudflareOptions | null {
  const workflowId = config.options?.['workflowId'] as string | undefined
  if (!workflowId) return null
  const dependencies = config.options?.['dependencies'] as Record<string, string> | undefined
  return { workflowId, dependencies }
}

export type DeployStage =
  | 'INITIALIZING'
  | 'GENERATING_CODE'
  | 'CODE_READY'
  | 'DETECTING_BINDINGS'
  | 'BINDINGS_READY'
  | 'CREATING_WORKER'
  | 'DEPLOYING'
  // The build is being handed to Cloudflare; from here the deploy can't be cancelled.
  | 'UPLOADING'
  | 'WORKER_DEPLOYED'
  | 'UPDATING_WORKFLOW'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED'

export interface DeployProgress {
  stage: DeployStage
  message: string
  progress: number
}

export type OnDeployProgress = (progress: DeployProgress) => void

/** The resource kinds a Cloudflare Worker can be given. */
const CLOUDFLARE_BINDING_KINDS = [
  'kv',
  'd1',
  'r2',
  'queue',
  'service',
  'workflow',
  'ai',
  'vectorize',
  'analytics_engine',
  'hyperdrive',
  'browser',
] as const

const BINDING_KIND_LABELS: Record<string, string> = {
  kv: 'KV namespace',
  d1: 'D1 database',
  r2: 'R2 bucket',
  queue: 'queue',
  service: 'service binding',
  workflow: 'workflow binding',
  ai: 'Workers AI binding',
  vectorize: 'Vectorize index',
  analytics_engine: 'Analytics Engine dataset',
  hyperdrive: 'Hyperdrive config',
  browser: 'Browser Rendering binding',
}

interface ProfileSource {
  source: string
  nodeId?: string
  path?: string
}

/** The IR sources a provider profile or accessor use can live in. */
function cloudflareProfileSources(ir: ArtifactIR): ProfileSource[] {
  const sources: ProfileSource[] = []
  for (const node of ir.nodes) {
    if (typeof node.data.code === 'string') {
      sources.push({ source: node.data.code, nodeId: node.id })
    }
  }
  if (ir.runtime?.triggerCode) sources.push({ source: ir.runtime.triggerCode })
  for (const file of ir.runtime?.files ?? []) {
    if (isProjectCodePath(file.path)) sources.push({ source: file.source, path: file.path })
  }
  return sources
}

/** Bindings declared in a profile or discovered through `kv(env, 'NAME')`. */
function cloudflareProfileRequirements(ir: ArtifactIR): RuntimeRequirement[] {
  const requirements: RuntimeRequirement[] = []
  const seen = new Set<string>()
  for (const source of cloudflareProfileSources(ir)) {
    const extracted = extractCloudflareSource(source.source)
    const bindings = [...(extracted.profile?.bindings ?? []), ...extracted.usage]
    for (const binding of bindings) {
      const key = `${binding.kind}:${binding.name}`
      if (seen.has(key)) continue
      seen.add(key)
      requirements.push({
        kind: 'binding',
        id: binding.kind,
        name: binding.name,
        label: `${BINDING_KIND_LABELS[binding.kind] ?? binding.kind} "${binding.name}"`,
        ...(source.nodeId && { nodeId: source.nodeId }),
        ...(source.path && { path: source.path }),
      })
    }
  }
  return requirements
}

/** Profile/accessor parse errors, attributed to the source that carried them. */
function cloudflareProfileErrors(ir: ArtifactIR): ValidationError[] {
  const errors: ValidationError[] = []
  for (const source of cloudflareProfileSources(ir)) {
    const extracted = extractCloudflareSource(source.source)
    for (const diagnostic of extracted.diagnostics) {
      errors.push({
        path: source.path
          ? `runtime.files.${source.path}`
          : source.nodeId
            ? `nodes.${source.nodeId}.data.code`
            : 'runtime.triggerCode',
        message: diagnostic.message,
        ...(source.nodeId && { nodeId: source.nodeId }),
      })
    }
  }
  return errors
}

const LOCAL_UNSUPPORTED: ReadonlySet<string> = new Set([
  'ai',
  'vectorize',
  'analytics_engine',
  'hyperdrive',
  'browser',
  'service',
  'workflow',
])

/** Bindings wrangler dev cannot provide; the session still starts, with warnings. */
export function localDevWarnings(ir: ArtifactIR | undefined): string[] {
  if (!ir) return []
  const warnings: string[] = []
  const seen = new Set<string>()
  const add = (name: string, type: string) => {
    if (seen.has(name) || !LOCAL_UNSUPPORTED.has(type)) return
    seen.add(name)
    warnings.push(
      `${BINDING_KIND_LABELS[type] ?? type} "${name}" is not emulated by local test — calls to it may fail.`,
    )
  }
  for (const binding of detectBindings(ir as unknown as WorkflowIR)) add(binding.name, binding.type)
  for (const binding of getSubWorkflowBindings(ir.nodes)) add(binding.binding, 'workflow')
  for (const binding of getSubScriptBindings(ir.nodes)) add(binding.binding, 'service')
  return warnings
}

function cloudflareBindingConflicts(ir: ArtifactIR): ValidationError[] {
  const declared = new Map(
    (ir.runtime?.resources ?? []).map((resource) => [resource.name, resource.kind]),
  )
  const errors: ValidationError[] = []
  // A declaration or an accessor call that would bind a reserved name is
  // refused; reading AwaitStep's own workflow binding
  // (`workflow(env, 'WORKFLOW')`) binds nothing and stays allowed.
  const reserved = new Set<string>()
  const refuseReserved = (name: string, where: { path?: string; nodeId?: string } = {}) => {
    if (!isReservedBindingName(name) || reserved.has(name)) return
    reserved.add(name)
    errors.push({
      path: where.path ?? `runtime.resources.${name}`,
      message: `Binding "${name}" uses a name AwaitStep keeps for itself (WORKFLOW and names starting with AWAITSTEP_); rename it`,
      ...(where.nodeId && { nodeId: where.nodeId }),
    })
  }
  for (const name of declared.keys()) refuseReserved(name)
  const seen = new Map<string, string>(declared)
  for (const source of cloudflareProfileSources(ir)) {
    const extracted = extractCloudflareSource(source.source)
    for (const binding of extracted.profile?.bindings ?? []) refuseReserved(binding.name, source)
    for (const binding of extracted.usage) {
      if (binding.kind !== 'workflow') refuseReserved(binding.name, source)
    }
    for (const binding of [...(extracted.profile?.bindings ?? []), ...extracted.usage]) {
      const kind = seen.get(binding.name)
      if (kind && kind !== binding.kind) {
        errors.push({
          path: `runtime.resources.${binding.name}`,
          message: `Binding "${binding.name}" is declared as ${kind} but the provider profile uses ${binding.kind}`,
        })
      } else {
        seen.set(binding.name, binding.kind)
      }
    }
  }
  return errors
}

/** Cloudflare's code for an instance id already in use (`workflows.api.error.instance.already_exists`). */
const INSTANCE_EXISTS = 10405

/** A refusal that says the Workflow or instance is gone, as `RunGoneError`; anything else as is. */
function goneOr(err: unknown): unknown {
  const what = goneFrom(err)
  return what ? new RunGoneError(what) : err
}

/** The project file a Cloudflare profile lives in. */
const CLOUDFLARE_PROFILE_PATH = 'providers/cloudflare.ts'

/**
 * The routes a deploy's options name: its deployment config's, or without those the one route of the
 * settings that came before it. One reading for the code that is generated and the deploy that is made.
 */
function configuredRoutes(
  options: Record<string, unknown> | undefined,
): Array<{ pattern: string; zoneName: string }> | undefined {
  const routes = (options?.['deploymentConfig'] as CloudflareDeploymentConfig | undefined)?.routes
  if (routes) return routes.map((r) => ({ pattern: r.pattern, zoneName: r.zoneName }))
  const legacy = options?.['deployConfig'] as
    { route?: { pattern: string; zoneName: string } } | undefined
  return legacy?.route
    ? [{ pattern: legacy.route.pattern, zoneName: legacy.route.zoneName }]
    : undefined
}

export class CloudflareWorkflowsAdapter implements WorkflowProvider, LocalDevProvider {
  readonly name = 'cloudflare'
  readonly bindingProfile: BindingProfile = {
    path: CLOUDFLARE_PROFILE_PATH,
    bindings: (source) =>
      (extractCloudflareSource(source).profile?.bindings ?? []).map((binding) => ({
        name: binding.name,
        kind: binding.kind,
        ...(binding.resourceName && { resourceName: binding.resourceName }),
      })),
  }
  readonly capabilities = {
    id: 'cloudflare',
    label: 'Cloudflare',
    handlerKinds: ['fetch', 'scheduled', 'queue'] as const,
    queueNamePattern: '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$',
    importSchemes: ['cloudflare', 'workerd'] as const,
    bindingKinds: CLOUDFLARE_BINDING_KINDS,
    bindingKindLabels: BINDING_KIND_LABELS,
    scheduleConfigKey: 'cronTriggers',
  }
  readonly supportedBindingKinds = CLOUDFLARE_BINDING_KINDS
  readonly importSchemes = ['cloudflare', 'workerd'] as const
  /** The settings schema; `observability: true` turns on this install's logging default. */
  readonly deploymentConfigSchema: typeof cloudflareDeploymentConfigSchema
  readonly deploymentConfigUiSchema: DeploymentConfigUiSchema
  private templateResolver?: TemplateResolver
  private deployer?: WranglerDeployer
  private hostTracksRuns: boolean
  private triggerRoots: string[]
  /** What a deployed Worker records unless its own deploy settings say (self-host's instance default). */
  private deployLogging: DeployLogging

  constructor(options?: {
    templateResolver?: TemplateResolver
    deployer?: WranglerDeployer
    /**
     * The generated code is run by a Worker that keeps each run's journal and tracker itself (a runner of
     * many workflows): its bundle carries neither, and tells that Worker of its inline nodes through the
     * step object it is handed (`step.mark`).
     */
    hostTracksRuns?: boolean
    /**
     * Paths a deployed Worker is reached at besides "/" and its routes' roots: where a deployer that mounts
     * each Worker under a path of its own puts it (`/fn/abc`). A Trigger node answers at these too.
     */
    triggerRoots?: readonly string[]
    /**
     * What a deployed Worker records when its deploy settings say nothing. Absent, the built-in
     * default: logs and traces on, not kept, one event per request.
     */
    deployLogging?: DeployLogging | null
  }) {
    this.templateResolver = options?.templateResolver
    this.deployer = options?.deployer
    this.hostTracksRuns = options?.hostTracksRuns === true
    this.triggerRoots = (options?.triggerRoots ?? []).filter((root) => root.startsWith('/'))
    this.deployLogging = options?.deployLogging ?? DEFAULT_DEPLOY_LOGGING
    this.deploymentConfigSchema = options?.deployLogging
      ? cloudflareDeploymentConfigSchemaFor(options.deployLogging)
      : cloudflareDeploymentConfigSchema
    this.deploymentConfigUiSchema = options?.deployLogging
      ? cloudflareDeploymentConfigUiSchemaFor(options.deployLogging)
      : cloudflareDeploymentConfigUiSchema
  }

  getDefaultDeploymentConfig(kind: 'workflow' | 'script' = 'workflow'): CloudflareDeploymentConfig {
    const observability = observabilityFor(this.deployLogging)
    return kind === 'script'
      ? { ...cloudflareDefaultDeploymentConfig, observability }
      : { ...cloudflareDefaultDeploymentConfig, observability, ...WORKFLOW_DEFAULT_ACCESS }
  }

  /**
   * What of a deploy's settings the workflow keeps as its own: logging that is
   * this install's default is the default's, so it is left out and the
   * workflow follows the default when it changes.
   */
  ownDeploymentConfig(config: Record<string, unknown>): Record<string, unknown> {
    if (!('observability' in config)) return config
    if (!isObservabilityDefault(config.observability, this.deployLogging)) return config
    const { observability: _default, ...own } = config
    return own
  }

  envBindings(ir: ArtifactIR): EnvBinding[] {
    return cloudflareEnvBindings(ir)
  }

  bindingEnvConflicts(ir: ArtifactIR, envNames: readonly string[]): string[] {
    return bindingEnvClashes(ir, envNames)
  }

  providerModules(sources: readonly string[]): GeneratedFile[] {
    const imported = sources.some((source) =>
      importSpecifiers(withoutComments(source)).some(
        (specifier) =>
          specifier === CLOUDFLARE_PRIMITIVES_IMPORT ||
          specifier.startsWith(`${CLOUDFLARE_PRIMITIVES_IMPORT}/`),
      ),
    )
    return imported ? [cloudflarePrimitivesModuleFile()] : []
  }

  /**
   * Bindings the workflow needs beyond the shared analyzer: declared and
   * inferred resource bindings, plus the workflow/service bindings a
   * sub-workflow or sub-script node creates.
   */
  requirements(ir: ArtifactIR): RuntimeRequirement[] {
    const requirements: RuntimeRequirement[] = []
    for (const binding of detectBindings(ir as unknown as WorkflowIR)) {
      requirements.push({
        kind: 'binding',
        id: binding.type,
        name: binding.name,
        label: `${BINDING_KIND_LABELS[binding.type] ?? binding.type} "${binding.name}"`,
      })
    }
    requirements.push(...cloudflareProfileRequirements(ir))
    for (const binding of getSubWorkflowBindings(ir.nodes)) {
      requirements.push({
        kind: 'binding',
        id: 'workflow',
        name: binding.binding,
        label: `workflow binding "${binding.binding}"`,
      })
    }
    for (const binding of getSubScriptBindings(ir.nodes)) {
      requirements.push({
        kind: 'binding',
        id: 'service',
        name: binding.binding,
        label: `service binding "${binding.binding}"`,
      })
    }
    // Custom-node templates are registry code, not IR: the shared analyzer
    // cannot see their imports. A template importing `cloudflare:*` or a
    // provider primitive is just as Cloudflare-only as node code.
    const seenProviders = new Set<string>()
    for (const node of ir.nodes) {
      const template = this.templateResolver?.getTemplate(node.type, node.provider)
      if (!template) continue
      for (const specifier of importSpecifiers(withoutComments(template))) {
        const provider = providerFromSpecifier(specifier)
        if (!provider || seenProviders.has(provider)) continue
        seenProviders.add(provider)
        requirements.push({
          kind: 'provider',
          id: provider,
          import: specifier,
          label: `${describeProvider(provider)}-only primitives (${specifier})`,
          nodeId: node.id,
        })
      }
    }
    return requirements
  }

  buildDeploymentConfigPreview(config: unknown) {
    // Parse through schema so preprocess normalizes booleans → objects
    const parsed = this.deploymentConfigSchema.safeParse(config)
    const c = (parsed.success ? parsed.data : config) as CloudflareDeploymentConfig
    const preview: Record<string, unknown> = {
      compatibility_date: c.compatibilityDate ?? defaultCompatibilityDate(),
      compatibility_flags: c.compatibilityFlags ?? WRANGLER_BASE_CONFIG.compatibility_flags,
    }

    if (c.workersDev !== undefined) preview.workers_dev = c.workersDev
    if (c.previewUrls !== undefined) preview.preview_urls = c.previewUrls

    const routes: Array<Record<string, unknown>> = []
    if (c.routes) {
      for (const r of c.routes) routes.push({ pattern: r.pattern, zone_name: r.zoneName })
    }
    if (c.customDomains) {
      for (const d of c.customDomains) routes.push({ pattern: d, custom_domain: true })
    }
    if (routes.length > 0) preview.routes = routes

    const crons = scheduleCrons(configSchedules(c.cronTriggers))
    if (crons.length > 0) preview.triggers = { crons }
    if (c.placement && c.placement.mode !== 'off') {
      preview.placement = { mode: c.placement.mode }
    }
    if (c.limits?.cpuMs) {
      preview.limits = { cpu_ms: c.limits.cpuMs }
    }
    // What the deploy writes: the workflow's own block as it is, else this
    // install's default. Merging the two would show settings it doesn't deploy.
    preview.observability = c.observability ?? observabilityFor(this.deployLogging)
    if (c.logpush) {
      preview.logpush = true
    }

    return { filename: 'wrangler.json', content: preview }
  }

  validate(ir: ArtifactIR): Result<void, ValidationError[]> {
    // Every source contributes: returning at the first one hid the provider's
    // own findings whenever the IR also had a structural problem, so a user
    // fixing one error immediately met the next.
    const result = validateArtifact(ir)
    const errors: ValidationError[] = result.ok ? [] : [...result.errors]
    errors.push(...validateBindingDeclarations(ir as unknown as WorkflowIR))
    errors.push(...validateCallBindings(ir))
    errors.push(...cloudflareProfileErrors(ir))
    errors.push(...cloudflareBindingConflicts(ir))
    return errors.length > 0 ? { ok: false, errors } : { ok: true, value: undefined }
  }

  isInternalEnvVar(name: string): boolean {
    return name.endsWith('_BINDING_ID')
  }

  deploymentName(workflowId: string): string {
    return workerName(workflowId)
  }

  validateCredentials(credentials: Record<string, string>) {
    if (/^[a-f0-9]{32}$/i.test(credentials.accountId ?? '')) return null
    return {
      field: 'accountId',
      error: 'An account ID is 32 letters and digits (0–9, a–f)',
    }
  }

  canDeployWith(credentials: Record<string, string>): boolean {
    return canDeployWithCredentials(credentials)
  }

  /**
   * Workers are named per account: any connection naming the account id reaches the same ones. Lower
   * case, as an id is accepted in either case and must match itself whichever was typed.
   */
  deployAccountOf(credentials: Record<string, string>): string | null {
    const accountId = credentials.accountId
    return typeof accountId === 'string' && accountId.length > 0 ? accountId.toLowerCase() : null
  }

  async verifyCredentials(config: ProviderConfig): Promise<CredentialsCheckResult> {
    const { accountId, apiToken } = extractCredentials(config)
    // An OAuth access token has no verify endpoint (its health is the account it can still
    // reach), and an account-owned API token verifies at its account, not at the user's.
    const oauth = config.credentials['authKind'] === 'oauth'
    const inspection = await checkCloudflareToken(
      apiToken,
      accountId,
      oauth
        ? { authKind: 'oauth', expiresAt: config.credentials['expiresAt'] ?? null }
        : { checkAccount: false },
    )
    if (inspection.status === 'active') return { valid: true }
    const invalid = inspection.status === 'invalid'
    if (oauth) {
      return {
        valid: false,
        error: invalid
          ? 'The OAuth connection is no longer authorized'
          : 'Failed to reach Cloudflare to check the OAuth connection',
      }
    }
    return {
      valid: false,
      error: invalid
        ? 'API token is invalid or expired'
        : 'Failed to verify API token with Cloudflare',
    }
  }

  inspectCredentials(
    credentials: Record<string, string>,
    options?: InspectOptions,
  ): Promise<CredentialsInspection> {
    return checkCloudflareToken(credentials.apiToken ?? '', credentials.accountId, {
      ...options,
      authKind: credentials.authKind === 'oauth' ? 'oauth' : 'api-token',
      // An OAuth connection has no expiring credential on its row: it renews.
      expiresAt: credentials.authKind === 'oauth' ? null : (credentials.expiresAt ?? null),
      expired:
        credentials.authKind === 'oauth' &&
        Boolean(credentials.expiresAt) &&
        Date.parse(credentials.expiresAt!) <= Date.now(),
    })
  }

  convertHandlers(source: string, target: 'workflow' | 'script'): HandlerConversionResult {
    const { files, crons, queueConfigs, queueNames } = handlerModulesFromTriggerCode(source, target)
    return { files, declarations: { crons, queueConfigs, queueNames } }
  }

  applyHandlerDeclarations(
    config: Record<string, unknown>,
    declarations: Record<string, unknown>,
  ): Record<string, unknown> {
    const {
      crons = [],
      queueConfigs = [],
      queueNames = [],
    } = declarations as Partial<Pick<HandlerConversion, 'crons' | 'queueConfigs' | 'queueNames'>>
    return withConversionSettings(config as Partial<CloudflareDeploymentConfig>, {
      crons,
      queueConfigs,
      queueNames,
    }) as Record<string, unknown>
  }

  generate(ir: ArtifactIR, config?: ProviderConfig): GeneratedBundle {
    const envVarNames = config?.envVars ? Object.keys(config.envVars) : undefined
    const triggerCode = config?.options?.['triggerCode'] as string | undefined
    const deploymentConfig = config?.options?.['deploymentConfig'] as
      CloudflareDeploymentConfig | undefined
    const retention = deploymentConfig?.retention
    const schedules = configSchedules(deploymentConfig?.cronTriggers)
    // A worker mounted under a route is reached at that route's root, not at "/".
    const triggerRoots = [...routeRoots(configuredRoutes(config?.options)), ...this.triggerRoots]
    if (ir.kind === 'script') {
      // A function deploys as a bundle too: the fetch entry, one module per
      // step (run by the in-request host), the runtime, the project files.
      return generateScriptBundle(ir as ScriptIR, {
        templateResolver: this.templateResolver,
        envVarNames,
        triggerCode,
        retention,
        schedules,
        triggerRoots,
        // A function reports its own calls when its deploy was given somewhere to report. Not where the
        // Worker that runs the code records them itself.
        reportRuns: !this.hostTracksRuns && Boolean(config?.envVars?.[REPORT_TOKEN_VAR]),
      })
    }
    // Workflows deploy as multi-file bundles: step code lives in per-node
    // modules with explicit params — no regex rewriting of user code.
    return generateWorkflowBundle(ir as WorkflowIR, {
      templateResolver: this.templateResolver,
      envVarNames,
      triggerCode,
      retention,
      schedules,
      triggerRoots,
      // Every deployed workflow carries the tracker's class; its runs are journaled when they have
      // somewhere to report. A test session's are journaled too: its entry prints what the journal says,
      // which is where the session's steps come from (`test-sessions/test-entry.ts`). None of it where the
      // Worker that runs the code tracks its runs itself.
      runTracker: !this.hostTracksRuns,
      reportRuns:
        !this.hostTracksRuns &&
        (Boolean(config?.envVars?.[REPORT_TOKEN_VAR]) || config?.options?.['testSession'] === true),
      stepMarks: this.hostTracksRuns,
    })
  }

  async deploy(
    bundle: GeneratedBundle,
    config: ProviderConfig,
    run?: DeployRunOptions,
  ): Promise<DeployResult> {
    const onProgress: OnDeployProgress | undefined = run?.onProgress
    const report = (stage: DeployStage, message: string, progress: number) => {
      onProgress?.({ stage, message, progress })
    }
    const cancelled = (): DeployResult => {
      report('CANCELLED', 'Deploy cancelled', 0)
      return { success: false, deploymentId: '', cancelled: true }
    }

    report('INITIALIZING', 'Preparing deployment', 5)

    const { accountId, apiToken } = extractCredentials(config)
    const opts = extractOptions(config)

    if (!opts) {
      report('FAILED', 'Missing workflowId', 0)
      return {
        success: false,
        deploymentId: '',
        error: 'workflowId is required in config.options',
      }
    }

    report('GENERATING_CODE', 'Compiling TypeScript to JavaScript', 15)
    let compiledBundle: GeneratedBundle
    try {
      compiledBundle = await compileBundle(bundle)
    } catch (err) {
      // transpileFile already names the file in its message.
      const message = err instanceof Error ? err.message : `Compile error: ${String(err)}`
      report('FAILED', message, 0)
      return {
        success: false,
        deploymentId: '',
        error: message,
      }
    }

    // The class the generated entry exports, as the bundle states it: the
    // wrangler config binds exactly that, whatever the workflow is called now.
    // Scripts have no `WorkflowEntrypoint` class, so it stays undefined and the
    // wrangler-config code path skips the primary workflow entry.
    const generatedClassName = bundle.entryClass

    report('CODE_READY', 'Code compiled successfully', 25)

    report('DETECTING_BINDINGS', 'Analyzing resource bindings', 35)

    // Auto-detect resource bindings from IR and resolve IDs from env vars
    const ir = config.options?.['ir'] as ArtifactIR | undefined
    const kind: 'workflow' | 'script' = ir?.kind === 'script' ? 'script' : 'workflow'
    let resolvedBindings: BindingRequirement[] | undefined
    if (ir) {
      const detected = withoutGuessedVariables(
        detectBindings(ir as unknown as WorkflowIR),
        Object.keys(config.envVars ?? {}),
      )
      const mappings =
        (config.options?.['deploymentConfig'] as CloudflareDeploymentConfig | undefined)
          ?.bindings ?? {}
      if (detected.length > 0) {
        const needsId = detected.filter(
          (b) => b.type === 'kv' || b.type === 'd1' || b.type === 'hyperdrive',
        )
        const missing: string[] = []
        const typeLabels: Record<string, string> = {
          kv: 'KV namespace',
          d1: 'D1 database',
          hyperdrive: 'Hyperdrive config',
        }
        // Variables and bindings share the Worker's one `env`. Prepare
        // refuses this first; a caller deploying without it still gets it.
        missing.push(...bindingEnvClashes(ir, Object.keys(config.envVars ?? {})))
        for (const b of detected) {
          const mapping = mappings[b.name]
          if (!mapping) continue
          if (mapping.kind && mapping.kind !== b.type) {
            missing.push(
              `Binding '${b.name}' is mapped as ${mapping.kind}, but the workflow declares ${b.type}`,
            )
            continue
          }
          const mapped = mapping.resourceId ?? mapping.resourceName
          if (mapped) b.resourceId = mapped
        }
        for (const b of needsId) {
          if (b.resourceId) continue
          if (b.source === 'declaration') {
            // A declared binding with no id still needs a connection mapping.
            // The <NAME>_BINDING_ID convention remains the legacy fallback.
            const envKey = `${b.name}_BINDING_ID`
            const id = config.envVars?.[envKey]?.value
            if (id) {
              b.resourceId = id
              continue
            }
            missing.push(
              `Binding '${b.name}' is not mapped for this deployment connection — map the ${typeLabels[b.type] ?? b.type} in Bindings`,
            )
            continue
          }
          const envKey = `${b.name}_BINDING_ID`
          const id = config.envVars?.[envKey]?.value
          if (id) {
            b.resourceId = id
          } else {
            missing.push(
              `Binding '${b.name}' is not mapped for this deployment connection — map the ${typeLabels[b.type] ?? b.type} in Bindings or set '${envKey}'`,
            )
          }
        }

        // Optionally resolve vectorize index names from env vars (legacy path;
        // a connection mapping or declaration already carries resourceId).
        for (const b of detected.filter(
          (b) => b.type === 'vectorize' && b.source !== 'declaration',
        )) {
          const envKey = `${b.name}_BINDING_ID`
          const id = config.envVars?.[envKey]?.value
          if (id && !b.resourceId) b.resourceId = id
        }
        if (missing.length > 0) {
          const errorMsg = missing.join('; ')
          report('FAILED', errorMsg, 0)
          return { success: false, deploymentId: '', error: errorMsg }
        }
        resolvedBindings = detected
      }
    }

    // Collect sub-workflow bindings from IR
    // The picked call targets as the API found them live on this account.
    const callTargets = (config.options?.['callTargets'] ?? {}) as ResolvedCallTargets
    const subWorkflowBindings = ir ? getSubWorkflowBindings(ir.nodes, callTargets) : []
    const subScriptBindings = ir ? getSubScriptBindings(ir.nodes, callTargets) : []
    // A workflow binding needs the class the target exports, as its live deploy recorded it. A deploy
    // from before AwaitStep kept it has none: Cloudflare can't bind that, so the target goes out again.
    const unbound = subWorkflowBindings.filter((binding) => !binding.className)
    if (unbound.length > 0) {
      const names = unbound.map((b) => b.label ?? `"${b.scriptName}"`).join(', ')
      const error = `${names} was deployed before AwaitStep kept its class, so Call Workflow can’t bind it. Deploy it again first.`
      report('FAILED', error, 0)
      return { success: false, deploymentId: '', error }
    }

    report('BINDINGS_READY', 'Resource bindings configured', 45)

    report('CREATING_WORKER', 'Preparing Cloudflare Worker', 55)
    report('DEPLOYING', 'Deploying to Cloudflare', 65)
    const { vars: varsMap, secrets: secretsMap } = config.envVars
      ? splitEnvVars(config.envVars)
      : { vars: {}, secrets: {} }
    const vars = Object.keys(varsMap).length > 0 ? varsMap : undefined
    const secrets = Object.keys(secretsMap).length > 0 ? secretsMap : undefined

    // Read typed deployment config (new path) with legacy fallback
    const deploymentConfig = config.options?.['deploymentConfig'] as
      CloudflareDeploymentConfig | undefined
    const routeEntries = configuredRoutes(config.options)

    const routes = routeEntries
      ? routeEntries.flatMap((r) => {
          const base = { pattern: r.pattern, zone_name: r.zoneName }
          const variants = [base]
          if (r.pattern.endsWith('/*')) {
            variants.push({ pattern: r.pattern.replace('/*', '*'), zone_name: r.zoneName })
          } else if (!r.pattern.endsWith('*')) {
            variants.push({ pattern: r.pattern.concat('*'), zone_name: r.zoneName })
          }
          return variants
        })
      : undefined

    const previewUrls =
      deploymentConfig?.previewUrls ?? (config.options?.['previewUrls'] as boolean | undefined)
    const workersDev =
      deploymentConfig?.workersDev ?? (config.options?.['workersDev'] as boolean | undefined)

    // Queue consumers and cron triggers: from the project's handler modules
    // when it has any (a `handlers/queue/<name>.ts` file is the consumer, the
    // schedules are declared on the workflow / deployment config), otherwise
    // from the `@queue` / `@scheduled` annotations in the trigger code.
    // Per-queue settings come from `deploymentConfig.queueConsumers` if
    // present; otherwise CF defaults apply.
    const triggerCodeForAnnotations = config.options?.['triggerCode'] as string | undefined
    const modules = projectHandlerModules(bundle.files)
    const queueConsumers = buildQueueConsumers(triggerCodeForAnnotations, deploymentConfig, modules)
    const cronTriggers = buildCronTriggers(triggerCodeForAnnotations, deploymentConfig, modules)
    const scheduleRefusal =
      schedulesProblem(deploymentConfig?.cronTriggers) ??
      scheduleProblem({
        hasScheduledModule: modules.scheduled !== undefined,
        crons: cronTriggers ?? [],
      })
    if (scheduleRefusal) {
      report('FAILED', scheduleRefusal, 0)
      return { success: false, deploymentId: '', error: scheduleRefusal }
    }

    if (!this.deployer) {
      report('FAILED', 'No deployer configured — deploy is not available on this runtime', 0)
      return { success: false, deploymentId: '', error: 'No deployer configured' }
    }

    if (run?.signal?.aborted) return cancelled()

    // Until the deployer reaches the upload its messages are preparation
    // (installing, checking the build); from `UPLOADING` on, the deploy has
    // gone to Cloudflare and can't be cancelled.
    let uploading = false
    const deployerProgress = onProgress
      ? (_stage: string, message: string) => {
          if (uploading) report('UPLOADING', message, 70)
          else report('DEPLOYING', message, 65)
        }
      : undefined
    const beforeUpload = async (): Promise<boolean> => {
      const go = run?.beforeUpload ? await run.beforeUpload() : true
      if (go) {
        uploading = true
        report('UPLOADING', 'Uploading to Cloudflare', 70)
      }
      return go
    }

    const result = await this.deployer.deploy(
      compiledBundle,
      {
        kind,
        workflowId: opts.workflowId,
        workflowName: cloudflareWorkflowName(opts.workflowId),
        className: generatedClassName,
        accountId,
        apiToken,
        packageName: config.options?.['packageName'] as string | undefined,
        vars,
        secrets,
        dependencies: opts.dependencies,
        bindings: resolvedBindings,
        subWorkflowBindings: subWorkflowBindings.length > 0 ? subWorkflowBindings : undefined,
        subScriptBindings: subScriptBindings.length > 0 ? subScriptBindings : undefined,
        previewUrls,
        workersDev,
        routes,
        customDomains: deploymentConfig?.customDomains,
        compatibilityDate: deploymentConfig?.compatibilityDate,
        compatibilityFlags: deploymentConfig?.compatibilityFlags,
        cronTriggers,
        placement: deploymentConfig?.placement,
        limits: deploymentConfig?.limits,
        observability: deploymentConfig?.observability,
        logpush: deploymentConfig?.logpush,
        overrides: ir ? cloudflareWranglerOverrides(ir) : undefined,
        queueConsumers,
      },
      deployerProgress,
      { signal: run?.signal, beforeUpload },
    )

    if (result.cancelled) return cancelled()
    if (!result.success) {
      report('FAILED', result.error ?? 'Deploy failed', 0)
      return { success: false, deploymentId: '', error: result.error ?? 'Deploy failed' }
    }

    report('WORKER_DEPLOYED', 'Worker deployed successfully', 80)
    report('UPDATING_WORKFLOW', 'Finalizing workflow configuration', 90)
    // wrangler attaches the consumers this deploy names and leaves the rest: a handler removed since the
    // last deploy would go on being sent its queue's messages. A deployer that put nothing on an account
    // attached none, and there may be no account to ask.
    const onAccount = this.deployer.deploysToAccount !== false
    const tidied = !onAccount
      ? { detached: [], warnings: [] }
      : await detachDroppedQueueConsumers(
          new CloudflareAPI({ accountId, apiToken }),
          result.workerName,
          (queueConsumers ?? []).map((consumer) => consumer.queue),
        )
    const warnings = [
      ...selfFedQueues(resolvedBindings ?? [], queueConsumers ?? []).map(selfFedQueueWarning),
      ...tidied.detached.map(detachedQueueNote),
      ...tidied.warnings,
    ]
    report('COMPLETED', 'Deployment complete', 100)
    return {
      success: true,
      deploymentId: result.workerName,
      ...(warnings.length > 0 && { warnings }),
      ...(tidied.detached.length > 0 && { detachedQueues: tidied.detached }),
      // The workflow's Cloudflare name as this deploy gave it: the id-based
      // `awaitstep-<id>`, the same rule as its Worker. Every later lookup
      // (start, events, status, pause/resume/terminate) applies
      // `sanitizedWorkflowName` once to this stored name, which leaves it
      // unchanged, so a rename never changes what a run is found under.
      // A function has no Workflow.
      ...(kind === 'workflow' && { deployedName: cloudflareWorkflowName(opts.workflowId) }),
      // The class this deploy bound as its entry: a caller deployed later binds exactly that.
      ...(kind === 'workflow' && generatedClassName && { entryClass: generatedClassName }),
      url: result.workerUrl,
      // Where the Worker is on the account: nowhere, for a deployer that put nothing there.
      ...(onAccount && {
        dashboardUrl: `https://dash.cloudflare.com/${accountId}/workers/services/view/${result.workerName}/production`,
      }),
    }
  }

  callFunction(request: FunctionCallRequest, fetcher?: typeof fetch): Promise<FunctionCallResult> {
    return callFunction(request, fetcher)
  }

  canCallUrl(url: string): boolean {
    return isCallableUrl(url)
  }

  flushRun(request: RunFlushRequest, fetcher?: typeof fetch): Promise<boolean> {
    return flushRun(request, fetcher)
  }

  runUrl(recordedUrl: string | null, deploySettings: unknown): string | null {
    if (!recordedUrl || !isCallableUrl(recordedUrl)) return null
    // Wrangler printed it: the worker's own address, whatever its routes.
    if (new URL(recordedUrl).hostname.endsWith('.workers.dev')) return recordedUrl
    // A route or domain URL only when the deploy's own settings give it under
    // today's rules. A deploy from before them recorded `https://host/v1` for
    // `host/v1/*` (the trailing slash is put back), and `https://*.acme.com`
    // for a wildcard route, which no request can reach.
    const parsed = cloudflareDeploymentConfigSchema.safeParse(deploySettings)
    if (!parsed.success) return null
    const expected = deployedWorkerUrl({
      stdout: '',
      routes: parsed.data.routes,
      customDomains: parsed.data.customDomains,
    })
    return expected === recordedUrl || expected === `${recordedUrl}/` ? expected : null
  }

  async trigger(
    _: string,
    params: unknown,
    config: ProviderConfig,
    options: { instanceId?: string } = {},
  ): Promise<{ instanceId: string }> {
    if (config.options?.['kind'] === 'script') {
      throw new Error(
        'Scripts have no instance lifecycle — call the function instead of triggering it',
      )
    }
    const { accountId, apiToken } = extractCredentials(config)
    const workflowName = sanitizedWorkflowName(config.options?.['workflowName'] as string)
    const retention = resolveRetention(
      (config.options?.['deploymentConfig'] as CloudflareDeploymentConfig | undefined)?.retention,
    )

    const api = new CloudflareAPI({ accountId, apiToken })
    try {
      const instance = await api.createInstance(workflowName, params, options.instanceId, retention)
      return { instanceId: instance.id }
    } catch (err) {
      if (options.instanceId && err instanceof CloudflareApiError && err.code === INSTANCE_EXISTS) {
        throw new InstanceExistsError(options.instanceId)
      }
      throw err
    }
  }

  async sendEvent(input: {
    instanceId: string
    type: string
    payload: unknown
    config: ProviderConfig
  }): Promise<void> {
    const { accountId, apiToken } = extractCredentials(input.config)
    const workflowName = sanitizedWorkflowName(input.config.options?.['workflowName'] as string)
    const api = new CloudflareAPI({ accountId, apiToken })
    try {
      await api.sendEvent(workflowName, input.instanceId, input.type, input.payload)
    } catch (err) {
      throw goneOr(err)
    }
  }

  async hasInstance(instanceId: string, config: ProviderConfig): Promise<boolean> {
    const { accountId, apiToken } = extractCredentials(config)
    const workflowName = sanitizedWorkflowName(config.options?.['workflowName'] as string)
    const api = new CloudflareAPI({ accountId, apiToken })
    try {
      await api.getInstanceStatus(workflowName, instanceId)
      return true
    } catch (err) {
      if (goneFrom(err) === 'instance') return false
      throw err
    }
  }

  async controlRun(
    action: 'pause' | 'resume' | 'terminate',
    input: { workflowName: string; instanceId: string; config: ProviderConfig },
  ): Promise<void> {
    const api = new CloudflareAPI(
      input.config.credentials as { accountId: string; apiToken: string },
    )
    const name = sanitizedWorkflowName(input.workflowName)
    try {
      if (action === 'pause') return await api.pauseInstance(name, input.instanceId)
      if (action === 'resume') return await api.resumeInstance(name, input.instanceId)
      return await api.terminateInstance(name, input.instanceId)
    } catch (err) {
      throw goneOr(err)
    }
  }

  async destroy(
    deploymentId: string,
    config: ProviderConfig,
  ): Promise<{ success: boolean; error?: string }> {
    const { accountId, apiToken } = extractCredentials(config)
    try {
      const api = new CloudflareAPI({ accountId, apiToken })
      // The Workflow first, which goes by the Worker's name: deleting the Worker alone leaves it on the
      // account, inactive, with its sleeping and waiting instances. A function has none, and its token
      // need not reach Workflows at all. None there (a takedown tried again has deleted it already) is
      // nothing to do, whatever words the 404 comes in: the Worker's delete below is what says whether
      // the takedown reached the account.
      if (config.options?.['kind'] !== 'script') {
        await api.deleteWorkflow(deploymentId).catch((err: unknown) => {
          if (!(err instanceof CloudflareApiError && err.status === 404)) throw err
        })
      }
      await api.deleteWorker(deploymentId)
      return { success: true }
    } catch (err) {
      const message = (err as Error).message
      // Worker already gone — treat as successful takedown
      if (message.includes('does not exist')) {
        return { success: true }
      }
      return { success: false, error: message }
    }
  }

  async stopLocalDev(): Promise<void> {
    await stopLocalDev()
  }

  async triggerLocalDev(body: unknown): Promise<{ status: number; data: unknown }> {
    if (!(await isPortListening(LOCAL_DEV_PORT))) {
      return { status: 400, data: { error: 'No active session — start local dev first' } }
    }
    const response = await fetch(`http://localhost:${LOCAL_DEV_PORT}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = await response.json().catch(() => null)
    return { status: response.status, data: data ?? { status: response.status } }
  }

  async localDevInstance(instanceId: string): Promise<{ status: number; data: unknown }> {
    if (!(await isPortListening(LOCAL_DEV_PORT))) {
      return { status: 400, data: { error: 'No active session' } }
    }
    const response = await fetch(
      `http://localhost:${LOCAL_DEV_PORT}?instanceId=${encodeURIComponent(instanceId)}`,
    )
    const data = await response.json().catch(() => null)
    return { status: response.status, data: data ?? { status: response.status } }
  }

  async readLocalDevLogs(since?: number): Promise<ProcessLogEntry[]> {
    return readLogs(since)
  }

  async startLocalDev(bundle: GeneratedBundle, options: LocalDevOptions): Promise<LocalDevSession> {
    const compiledBundle = await compileBundle(bundle)
    const session = await startLocalDev(compiledBundle, options)
    const warnings = localDevWarnings(options.ir)
    return warnings.length > 0 ? { ...session, warnings } : session
  }
}

/**
 * Transpiles every code file (entry + modules) and rewrites their paths to
 * .js so wrangler uploads plain JavaScript; config/meta files pass through.
 */
function extractCredentials(config: ProviderConfig): {
  accountId: string
  apiToken: string
} {
  const accountId = config.credentials['accountId']
  const apiToken = config.credentials['apiToken']
  if (!accountId || !apiToken) {
    throw new Error('accountId and apiToken are required in credentials')
  }
  return { accountId, apiToken }
}

/**
 * Returns the queue-consumer wiring for wrangler.json based on `@queue function NAME(...)`
 * annotations in the trigger code, merged with per-queue settings.
 *
 * Settings merge in priority order (highest wins):
 *   1. `deploymentConfig.queueConsumers` — per-environment override from the
 *      deployment config (lets dev/staging/prod tune independently).
 *   2. The handler's inline `@config { ... }` block — the source-co-located
 *      default for the queue.
 *   3. CF defaults (no field) — `max_batch_size: 10`, `max_batch_timeout: 5s`,
 *      `max_retries: 3`.
 *
 * Returns `undefined` when there are no `@queue` declarations (no consumer
 * block emitted in wrangler.json).
 *
 * Annotation parse errors are silently swallowed here — they're already
 * surfaced as a structured DeployResult by the codegen path that runs first
 * (see `generate()` above).
 */
export function buildQueueConsumers(
  triggerCode: string | undefined,
  deploymentConfig: CloudflareDeploymentConfig | undefined,
  modules: ProjectHandlerModules = { queues: [] },
):
  | Array<{
      queue: string
      maxBatchSize?: number
      maxBatchTimeout?: number
      maxRetries?: number
      deadLetterQueue?: string
      maxConcurrency?: number
    }>
  | undefined {
  let handlers: Array<{
    /** JS function identifier — used to match deployment config overrides. */
    name: string
    /** CF-valid queue name — used in the wrangler `queue` field. */
    queueName: string
    config?: Record<string, string | number | boolean>
  }>
  if (hasHandlerModules(modules)) {
    // The file is the declaration: handlers/queue/<name>.ts consumes <name>.
    if (modules.queues.length === 0) return undefined
    handlers = modules.queues.map(({ queue }) => ({ name: queue, queueName: queue }))
  } else {
    if (!triggerCode) return undefined
    try {
      const parsed = parseAnnotations(triggerCode)
      if (parsed.mode !== 'strict' || parsed.queueHandlers.length === 0) return undefined
      handlers = parsed.queueHandlers.map((q) => ({
        name: q.name,
        queueName: q.queueName ?? q.name,
        config: q.config,
      }))
    } catch {
      return undefined
    }
  }

  // Deployment-config overrides may be keyed by either the JS function name
  // or the CF queue name — try both so users can write either form in the
  // queueConsumers field of the deployment config.
  const overridesByJsName = new Map(
    (deploymentConfig?.queueConsumers ?? []).map((c) => [c.queue, c] as const),
  )
  return handlers.map(({ name, queueName, config }) => {
    const override = overridesByJsName.get(name) ?? overridesByJsName.get(queueName)
    const merged: Record<string, unknown> = { queue: queueName }
    // Layer (2): inline @config block.
    if (config) {
      for (const [k, v] of Object.entries(config)) merged[k] = v
    }
    // Layer (1): deploymentConfig override (highest priority).
    if (override) {
      if (override.maxBatchSize !== undefined) merged.maxBatchSize = override.maxBatchSize
      if (override.maxBatchTimeout !== undefined) merged.maxBatchTimeout = override.maxBatchTimeout
      if (override.maxRetries !== undefined) merged.maxRetries = override.maxRetries
      if (override.deadLetterQueue !== undefined) merged.deadLetterQueue = override.deadLetterQueue
      if (override.maxConcurrency !== undefined) merged.maxConcurrency = override.maxConcurrency
    }
    return merged as {
      queue: string
      maxBatchSize?: number
      maxBatchTimeout?: number
      maxRetries?: number
      deadLetterQueue?: string
      maxConcurrency?: number
    }
  })
}

/**
 * Returns the Cron Triggers to deploy: those of legacy `@scheduled` annotations
 * and those that drive the schedules in `deploymentConfig.cronTriggers`, deduped while preserving the
 * order in which they first appear. Returns undefined when neither source
 * contributes any cron; the wrangler config then says so with an empty list,
 * which is what takes a removed schedule off the Worker.
 *
 * Annotation parse errors are silently swallowed here — they're already
 * surfaced by the codegen path that runs first.
 */
export function buildCronTriggers(
  triggerCode: string | undefined,
  deploymentConfig: CloudflareDeploymentConfig | undefined,
  modules: ProjectHandlerModules = { queues: [] },
): string[] | undefined {
  const seen = new Set<string>()
  const out: string[] = []
  // With handler modules the schedules are declared in the deployment
  // config, never read from code.
  if (triggerCode && !hasHandlerModules(modules)) {
    try {
      const parsed = parseAnnotations(triggerCode)
      if (parsed.mode === 'strict') {
        for (const sh of parsed.scheduledHandlers) {
          for (const cron of sh.crons ?? []) {
            if (!seen.has(cron)) {
              seen.add(cron)
              out.push(cron)
            }
          }
        }
      }
    } catch {
      // Ignore — codegen path raises this as a structured DeployResult.
    }
  }
  // A schedule in UTC is its own trigger; one in another timezone has the UTC
  // triggers its times fall on, checked against its own clock when they fire.
  for (const cron of scheduleCrons(configSchedules(deploymentConfig?.cronTriggers))) {
    if (!seen.has(cron)) {
      seen.add(cron)
      out.push(cron)
    }
  }
  return out.length > 0 ? out : undefined
}
