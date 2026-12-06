import { nanoid } from 'nanoid'
import type { WorkflowProvider, ProviderConfig, GeneratedBundle } from '@awaitstep/codegen'
import {
  PROJECT_CONNECTION_REASONS,
  REPORT_TOKEN_VAR,
  REPORT_URL_VAR,
  migrateArtifact,
  type ArtifactIR,
  type ScheduleEntry,
} from '@awaitstep/ir'
import type { DatabaseAdapter, DeploymentLibraryVersion, Workflow } from '@awaitstep/db'
import type { WranglerDeployer } from '@awaitstep/provider-cloudflare'
import type { AppNodeRegistry } from './node-registry.js'
import { prepareWorkflow, isPrepareError } from './workflow-prepare.js'
import { resolveProvider } from './provider-resolver.js'
import { signReportToken } from './run-report-token.js'
import { reportWarnings } from './run-report-address.js'
import type { RunReports } from './run-reports.js'

/** A deploy, a config read or a preview with an account that isn't one of the project's (23a). */
export const CONNECTION_NOT_SERVING = PROJECT_CONNECTION_REASONS.notProjects

export interface DeployContext {
  adapter: WorkflowProvider
  bundle: GeneratedBundle
  providerConfig: ProviderConfig
  ir: ArtifactIR
  versionId: string
  versionNumber: number
  connectionId: string
  connectionName: string
  resolvedDeploymentConfig: unknown
  connectionProvider: string
  /** The library versions the bundle carries, recorded with the deployment. */
  library: DeploymentLibraryVersion[]
  /** What the person deploying should know of a deploy that goes ahead all the same. */
  warnings: string[]
  /** The id the deploy is recorded under. Its report token names it, so it is made with the bundle. */
  deploymentId: string
  /** Its code reports its runs, under a token that names the deploy. */
  reports: boolean
}

export interface DeployPrepareError {
  error: string
  status: number
  details?: unknown
}

interface DeployPrepareInput {
  db: DatabaseAdapter
  workflow: Workflow
  organizationId: string
  projectId: string
  connectionId: string
  versionId?: string
  nodeRegistry?: AppNodeRegistry
  appName?: string
  deploymentConfig?: unknown
  deployer?: WranglerDeployer
  runReports?: RunReports
}

export async function prepareDeploy(
  input: DeployPrepareInput,
): Promise<DeployContext | DeployPrepareError> {
  const { db, workflow, organizationId, projectId, connectionId, appName } = input

  // The version live on this account is locked: nothing replaces it there.
  if (await db.isLiveVersionLocked(workflow.id, connectionId)) {
    return {
      error: 'The version deployed on this account is locked — unlock it before deploying',
      status: 400,
    }
  }

  // Connection, with whether it is one of the workflow's project's accounts —
  // added or owned, and still serving it (org filter in SQL). Only new deploys
  // are held to the list: takedown and run controls are not.
  const found = await db.getConnectionForProject(connectionId, organizationId, projectId)
  if (!found) {
    return { error: 'Connection not found', status: 404 }
  }
  if (!found.covered) {
    return { error: CONNECTION_NOT_SERVING, status: 403 }
  }
  const connection = found.connection

  // Version lock check. The row is handed to the prepare below rather than
  // read twice — the lock and the IR are two questions about one row.
  const version = input.versionId ? await db.getWorkflowVersionById(input.versionId) : undefined
  // Another workflow's version is not found, before anything is said about its lock.
  if (input.versionId && (!version || version.workflowId !== input.workflow.id)) {
    return { error: 'Version not found', status: 404 }
  }
  if (version?.locked === 1) {
    return { error: 'Version is locked', status: 400 }
  }

  // The raw IR is the only place a v2 workflow's `trigger.cron` still lives;
  // it was removed from the current schema with no deployment-config row to
  // hold it. Seed it once, while loading an old version for deploy.
  const rawVersion =
    version ??
    (workflow.currentVersionId
      ? await db.getWorkflowVersionById(workflow.currentVersionId)
      : undefined)
  // The schedules come from the workflow's Trigger node, not the stored settings.
  const schedules = triggerSchedulesFromIr(rawVersion?.ir)

  // Initial adapter for config schema validation (no installed-node templates yet)
  const initialAdapter = resolveProvider(connection.provider, {
    deployer: input.deployer,
  })

  // Resolve deployment config: request body → stored → legacy → defaults
  const resolvedConfig = await resolveDeploymentConfig({
    provided: input.deploymentConfig,
    db,
    workflowId: workflow.id,
    connectionId,
    workflow,
    adapter: initialAdapter,
    schedules,
  })
  if ('error' in resolvedConfig) {
    return resolvedConfig
  }

  // Shared workflow preparation (IR, validation, env vars, codegen). It
  // merges installed-node templates into the registry and generates the
  // bundle — the deployable one: the connection's provider and the resolved
  // deployment config are generation's remaining inputs, so they go in here
  // rather than into a second generate pass whose output nothing had checked.
  // Where this deploy's runs report, when they do: a function has no runs, and a provider whose own runtime
  // tracks them hands its code neither address nor token.
  const reports =
    workflow.kind !== 'script' && initialAdapter.tracksRuns !== true ? input.runReports : undefined
  // This deploy's id, made here because its report token names it: the deploy's own key. The token works
  // while the deploy is on its way and, once it is live, is the workflow's only one on that account, so what
  // an earlier deploy was given stops with that deploy. No secret: the token is this API's signature over it.
  const deploymentId = nanoid()
  const reportKey = reports && rawVersion ? deploymentId : undefined
  const prepared = await prepareWorkflow({
    db,
    workflow,
    organizationId,
    projectId,
    nodeRegistry: input.nodeRegistry,
    versionId: input.versionId,
    // Null only when the id names no row, which the prepare answers with its
    // own 404; passing it through would claim the row was never asked for.
    ...(version && { version }),
    provider: connection.provider,
    connectionId: connection.id,
    deploymentConfig: resolvedConfig.config,
    ...(reports &&
      rawVersion &&
      reportKey && {
        deployEnv: {
          [REPORT_URL_VAR]: { value: reports.url, isSecret: false },
          [REPORT_TOKEN_VAR]: {
            value: await signReportToken(reports.secret, {
              organizationId,
              workflowId: workflow.id,
              connectionId,
              versionId: rawVersion.id,
              versionNumber: rawVersion.version,
              key: reportKey,
            }),
            isSecret: true,
          },
        },
      }),
  })

  if (isPrepareError(prepared)) return prepared

  // The adapter the deploy itself runs through: same provider and the same
  // merged template resolver the prepare generated with, plus the deployer.
  const adapter = resolveProvider(connection.provider, {
    templateResolver: prepared.nodeRegistry.templateResolver,
    deployer: input.deployer,
  })

  // Provider config with credentials
  const creds = JSON.parse(connection.credentials) as Record<string, string>
  const providerConfig: ProviderConfig = {
    provider: connection.provider,
    credentials: creds,
    options: {
      workflowId: workflow.id,
      workflowName: workflow.name,
      ir: prepared.ir,
      ...(prepared.dependencies && { dependencies: prepared.dependencies }),
      ...(appName && { packageName: appName }),
      ...(prepared.ir.runtime?.triggerCode && { triggerCode: prepared.ir.runtime.triggerCode }),
      deploymentConfig: resolvedConfig.config,
    },
    envVars: prepared.envVars,
  }

  // Credential verification
  const credCheck = await adapter.verifyCredentials(providerConfig)
  if (!credCheck.valid) {
    return { error: credCheck.error ?? 'Invalid credentials', status: 403 }
  }

  return {
    adapter,
    bundle: prepared.bundle,
    providerConfig,
    ir: prepared.ir,
    versionId: prepared.versionId,
    versionNumber: prepared.versionNumber,
    connectionId,
    connectionName: connection.name,
    resolvedDeploymentConfig: resolvedConfig.config,
    connectionProvider: connection.provider,
    library: prepared.library,
    warnings: reports ? reportWarnings(reports) : [],
    deploymentId,
    reports: reportKey !== undefined,
  }
}

export function isDeployError(
  result: DeployContext | DeployPrepareError,
): result is DeployPrepareError {
  return 'error' in result
}

// --- Config resolution ---

interface ResolveConfigInput {
  provided?: unknown
  db: DatabaseAdapter
  workflowId: string
  connectionId: string
  workflow: Workflow
  adapter: WorkflowProvider
  schedules: ScheduleEntry[]
}

type ResolvedConfig = { config: unknown } | DeployPrepareError

async function resolveDeploymentConfig(input: ResolveConfigInput): Promise<ResolvedConfig> {
  const { provided, db, workflowId, connectionId, workflow, adapter } = input
  // Each source sits on the kind's defaults: a setting it leaves out deploys as
  // the default says (a workflow's workers.dev is off, D-9), not as wrangler's.
  const defaults = adapter.getDefaultDeploymentConfig(workflow.kind) as Record<string, unknown>
  const onDefaults = (config: unknown) => ({ ...defaults, ...(config as Record<string, unknown>) })

  // 1. Request body config (highest priority)
  if (provided !== undefined) {
    const parsed = adapter.deploymentConfigSchema.safeParse(provided)
    if (!parsed.success) {
      return { error: 'Invalid deployment config', status: 422, details: parsed.error }
    }
    return { config: withSchedules(onDefaults(parsed.data), adapter, input.schedules) }
  }

  // 2. Stored deployment config
  const stored = await db.getDeploymentConfig(workflowId, connectionId)
  if (stored) {
    const storedConfig = JSON.parse(stored.config) as Record<string, unknown>
    // Strip legacy `triggerCode` written by older deploys before it moved to
    // workflow.triggerCode. Without this, strict() rejects the whole row and
    // the user loses their saved routes/flags.
    delete storedConfig.triggerCode
    const parsed = adapter.deploymentConfigSchema.safeParse(storedConfig)
    if (parsed.success) {
      return { config: withSchedules(onDefaults(parsed.data), adapter, input.schedules) }
    }
    // Stored config is stale/invalid — fall through to legacy/defaults
  }

  // 3. Legacy workflow fields (backward compat during migration)
  const legacyConfig = normalizeLegacyConfig(workflow)
  if (legacyConfig) {
    const parsed = adapter.deploymentConfigSchema.safeParse(legacyConfig)
    if (parsed.success) {
      return { config: withSchedules(onDefaults(parsed.data), adapter, input.schedules) }
    }
  }

  // 4. Provider defaults
  return { config: withSchedules(defaults, adapter, input.schedules) }
}

function normalizeLegacyConfig(workflow: Workflow): unknown | undefined {
  const legacy = workflow.deployConfig ? JSON.parse(workflow.deployConfig) : undefined
  if (!legacy) return undefined

  return {
    ...(legacy?.route && {
      routes: [{ pattern: legacy.route.pattern, zoneName: legacy.route.zoneName }],
    }),
  }
}

/** The schedules a stored version's Trigger node declares; none without a trigger. */
export function triggerSchedulesFromIr(irText: string | undefined): ScheduleEntry[] {
  if (!irText) return []
  try {
    const doc = migrateArtifact(JSON.parse(irText)) as { trigger?: { schedules?: unknown } }
    const schedules = doc.trigger?.schedules
    return Array.isArray(schedules) ? (schedules as ScheduleEntry[]) : []
  } catch {
    return []
  }
}

/**
 * The deploy config with the provider's schedule setting set to the
 * workflow's schedules: a value saved in the deploy settings before schedules
 * moved to the Trigger node is replaced, so nothing fires that the canvas
 * doesn't show. A provider without that setting keeps its config as it is.
 */
function withSchedules(
  config: unknown,
  adapter: WorkflowProvider,
  schedules: ScheduleEntry[],
): unknown {
  const key = adapter.capabilities?.scheduleConfigKey
  if (!key || config === null || typeof config !== 'object' || Array.isArray(config)) {
    return config
  }
  const { [key]: _saved, ...rest } = config as Record<string, unknown>
  return schedules.length > 0 ? { ...rest, [key]: schedules } : rest
}
