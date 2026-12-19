import { nanoid } from 'nanoid'
import type { WorkflowProvider, ProviderConfig, GeneratedBundle } from '@awaitstep/codegen'
import { ownDeploymentConfig, resolveDeploymentConfig } from './stored-deploy-config.js'
import {
  PROJECT_CONNECTION_REASONS,
  REPORT_TOKEN_VAR,
  REPORT_URL_VAR,
  type ArtifactIR,
  type DeployLogging,
} from '@awaitstep/ir'
import type { DatabaseAdapter, DeploymentLibraryVersion, WorkflowScope } from '@awaitstep/db'
import { workflowRowOf } from './workflow-row.js'
import type { WranglerDeployer } from '@awaitstep/provider-cloudflare'
import type { AppNodeRegistry } from './node-registry.js'
import { prepareWorkflow, isPrepareError } from './workflow-prepare.js'
import { resolveDeployCalls } from './call-reach.js'
import { storedDocument } from './version-save.js'
import { triggerSchedulesFromIr } from './schedule-config.js'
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
  /**
   * What a successful deploy asked to keep its settings remembers as this
   * workflow's settings on the account: the resolved config, less what the
   * provider says only repeats the install's default (its logging) — storing
   * that would pin the workflow to the default of the day. Absent when the
   * deploy's settings are for it alone.
   */
  rememberedConfig?: Record<string, unknown>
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
  /** The request's workflow; its legacy deploy config and build columns are read here. */
  workflow: WorkflowScope
  organizationId: string
  projectId: string
  connectionId: string
  versionId?: string
  nodeRegistry?: AppNodeRegistry
  appName?: string
  /** Settings for this deploy, laid over the ones saved for the account. */
  deploymentConfig?: Record<string, unknown>
  /** Keep this deploy's settings as the account's once it succeeds. */
  saveConfig?: boolean
  deployer?: WranglerDeployer
  runReports?: RunReports
  /** What a deployed Worker records unless the config says (self-host's instance default). */
  deployLogging?: DeployLogging | null
}

export async function prepareDeploy(
  input: DeployPrepareInput,
): Promise<DeployContext | DeployPrepareError> {
  const { db, organizationId, projectId, connectionId, appName } = input

  // Three reads that wait on nothing but the request, made together: the
  // account (its credentials, whether it is one of the project's — added or
  // owned, and still serving it, org filter in SQL — whether the version live
  // on it is locked, and the settings saved for it, in one statement); the
  // columns a request's scope leaves unread; and the version to deploy, the
  // one asked for or the workflow's current one.
  const versionRef = input.versionId ?? input.workflow.currentVersionId
  const [found, workflow, asked] = await Promise.all([
    db.getConnectionForDeploy(connectionId, organizationId, projectId, input.workflow.id),
    workflowRowOf(db, input.workflow),
    versionRef ? db.getWorkflowVersion(input.workflow.id, versionRef) : null,
  ])
  if (!workflow) return { error: 'Workflow not found', status: 404 }
  // Only new deploys are held to the project's list: takedown and run controls are not.
  if (!found) {
    return { error: 'Connection not found', status: 404 }
  }
  // The version live on this account is locked: nothing replaces it there.
  if (found.liveLocked) {
    return {
      error:
        'The version deployed on this account is locked — unlock it in the dashboard before deploying',
      status: 400,
    }
  }
  if (!found.covered) {
    return { error: CONNECTION_NOT_SERVING, status: 403 }
  }
  const connection = found.connection

  // Version lock check. The row is handed to the prepare below rather than
  // read twice — the lock and the IR are two questions about one row.
  const version = input.versionId ? (asked ?? undefined) : undefined
  // Another workflow's version is not found (the read is held to this
  // workflow), before anything is said about its lock.
  if (input.versionId && !version) {
    return { error: 'Version not found', status: 404 }
  }
  if (version?.locked === 1) {
    return { error: 'Version is locked — unlock it in the dashboard before deploying', status: 400 }
  }

  // The raw IR is the only place a v2 workflow's `trigger.cron` still lives;
  // it was removed from the current schema with no deployment-config row to
  // hold it. Seed it once, while loading an old version for deploy.
  const rawVersion = asked ?? undefined
  // The schedules come from the workflow's Trigger node, not the stored settings.
  const schedules = triggerSchedulesFromIr(rawVersion?.ir)

  // Initial adapter for config schema validation (no installed-node templates yet)
  const initialAdapter = resolveProvider(connection.provider, {
    deployer: input.deployer,
    ...(input.deployLogging && { deployLogging: input.deployLogging }),
  })

  // Resolve deployment config: the request's settings over the saved (else
  // legacy) ones, over the defaults.
  const resolvedConfig = resolveDeploymentConfig({
    provider: initialAdapter,
    kind: workflow.kind,
    stored: found.storedConfig,
    legacy: workflow.deployConfig,
    ...(input.deploymentConfig !== undefined && { override: input.deploymentConfig }),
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
  // Where this deploy's runs report, when they do: a provider whose own runtime tracks them hands its code
  // neither address nor token. A function reports each call it has answered, and one that says it does is
  // left to: where its reports could not arrive it is given nowhere to send them, and its calls are
  // recorded by whoever makes them.
  const reportsItself =
    initialAdapter.tracksRuns !== true &&
    !(workflow.kind === 'script' && input.runReports?.unreachable)
  const reports = reportsItself ? input.runReports : undefined
  // This deploy's id, made here because its report token names it: the deploy's own key. The token works
  // while the deploy is on its way and, once it is live, is the workflow's only one on that account, so what
  // an earlier deploy was given stops with that deploy. No secret: the token is this API's signature over it.
  const deploymentId = nanoid()
  const reportKey = reports && rawVersion ? deploymentId : undefined
  // What its picked call targets are live as on this account waits on nothing the prepare does: their
  // ids are in the version read above. Read beside it.
  const storedIr = rawVersion ? storedDocument(rawVersion.ir) : null
  const [prepared, calls] = await Promise.all([
    prepareWorkflow({
      db,
      workflow,
      organizationId,
      projectId,
      nodeRegistry: input.nodeRegistry,
      versionId: input.versionId,
      // The row read above, the asked version or the current one, so the
      // prepare reads it no second time. Null only when the id names no row,
      // which the prepare answers with its own 404; passing it through would
      // claim the row was never asked for.
      ...(rawVersion && { version: rawVersion }),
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
    }),
    storedIr
      ? resolveDeployCalls(
          db,
          workflow.id,
          organizationId,
          { id: connection.id, name: connection.name },
          storedIr,
        )
      : Promise.resolve({ resolved: {} }),
  ])

  if (isPrepareError(prepared)) return prepared
  // Each target is bound as it is live on this account; one that isn't, Cloudflare can't bind.
  if ('problems' in calls) {
    const [first, ...rest] = calls.problems
    return {
      error: first!.message,
      status: 400,
      ...(rest.length > 0 && { details: calls.problems }),
    }
  }

  // The adapter the deploy itself runs through: same provider and the same
  // merged template resolver the prepare generated with, plus the deployer.
  const adapter = resolveProvider(connection.provider, {
    templateResolver: prepared.nodeRegistry.templateResolver,
    deployer: input.deployer,
    ...(input.deployLogging && { deployLogging: input.deployLogging }),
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
      callTargets: calls.resolved,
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
    ...(input.saveConfig && {
      rememberedConfig: ownDeploymentConfig(
        adapter,
        resolvedConfig.config as Record<string, unknown>,
      ),
    }),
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
