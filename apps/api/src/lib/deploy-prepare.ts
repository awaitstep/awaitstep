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
import {
  commitProjectFiles,
  filesChangedSince,
  readForSave,
  storedDocument,
} from './version-save.js'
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
  /**
   * The version's stored text the bundle was built from. The deploy's record
   * is made only while the version still holds it, so a save landing while
   * the deploy was being prepared is never recorded as what went out. Left
   * out by a deployer whose build does not come from the stored version.
   */
  versionText?: string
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

/** The 409 of a deploy whose version was saved again, locked or deleted while it was starting. */
export const DEPLOY_OVERTAKEN = 'This workflow changed while the deploy was starting. Deploy again.'

const VERSION_LOCKED = 'This version is locked. Unlock it in the dashboard before you deploy.'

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
  /**
   * The version to deploy, as it was saved. With none, the newest goes out,
   * and file changes made since it was saved are saved into a version first.
   */
  versionId?: string
  /** Who deploys: file changes saved on the way are saved as theirs. */
  userId: string
  /**
   * Whether this deploy may save file changes into a version first. A caller
   * that may deploy but not change the workflow passes false: the newest
   * version then goes out as it was saved, and the deploy says so when files
   * changed since. Default: it may.
   */
  saveFiles?: boolean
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

  // The reads that wait on nothing but the request, made together: the
  // account (its credentials, whether it is one of the project's — added or
  // owned, and still serving it, org filter in SQL — whether the version live
  // on it is locked, and the settings saved for it, in one statement); the
  // columns a request's scope leaves unread; the version asked for; and what
  // a deploy of the newest version needs to see whether files changed since
  // it was saved — the newest version and the live files.
  const { versionId } = input
  const namesNewest = versionId !== undefined && versionId === input.workflow.currentVersionId
  const [found, workflow, named, newest, liveFiles] = await Promise.all([
    db.getConnectionForDeploy(connectionId, organizationId, projectId, input.workflow.id),
    workflowRowOf(db, input.workflow),
    versionId ? db.getWorkflowVersion(input.workflow.id, versionId) : null,
    versionId ? null : readForSave(db, input.workflow.id),
    namesNewest ? db.listWorkflowFiles(input.workflow.id) : null,
  ])
  if (!workflow) return { error: 'Workflow not found', status: 404 }
  // Deploys, runs and run controls are held to the project's list; takedown is not.
  if (!found) {
    return { error: 'Connection not found', status: 404 }
  }
  // The version live on this account is locked: nothing replaces it there.
  if (found.liveLocked) {
    return {
      error:
        'The version deployed on this account is locked. Unlock it in the dashboard before you deploy.',
      status: 400,
    }
  }
  if (!found.covered) {
    return { error: CONNECTION_NOT_SERVING, status: 403 }
  }
  const connection = found.connection

  // What goes out is always the files a version holds, so the version a
  // deployment names is the code that went live. A version asked for deploys
  // as it was saved. With none asked for, the newest goes out, and file
  // changes made since it was saved are saved first: over it while it never
  // went out, else as the next version. Only once the account has passed.
  const warnings: string[] = []
  let version = named ?? undefined
  if (newest?.latest) {
    const { latest } = newest
    // A locked newest version is refused before anything is saved.
    if (latest.locked === 1) return { error: VERSION_LOCKED, status: 400 }
    if (input.saveFiles === false) {
      // Saving is not this caller's to do: the newest version goes out as it was saved.
      version = latest
      if (filesChangedSince(latest, newest.files)) {
        warnings.push(
          `v${latest.version} was deployed as it was saved. Files changed since are not in it: saving them into a version takes permission to change the workflow.`,
        )
      }
    } else {
      const saved = await commitProjectFiles(
        db,
        { workflowId: workflow.id, userId: input.userId, legacyTriggerCode: workflow.triggerCode },
        newest,
      )
      // Saved again between this deploy's read and its write, twice over.
      if (saved.status === 409) return { error: DEPLOY_OVERTAKEN, status: 409 }
      // Its versions were deleted meanwhile: there is none to deploy.
      if (saved.status === 404) return { error: saved.error, status: 404 }
      // A row no file can be saved into deploys as it is, to the prepare's own answer.
      version = 'version' in saved ? saved.version : latest
      if (saved.status === 201) {
        warnings.push(
          `Files changed after v${latest.version} was saved. They were saved as v${saved.version.version}, the version deployed.`,
        )
      } else if (version.ir !== latest.ir) {
        warnings.push(
          `Files changed after v${latest.version} was saved. They were saved into it before it went out.`,
        )
      }
    }
  } else if (version && liveFiles && filesChangedSince(version, liveFiles)) {
    warnings.push(
      `v${version.version} was deployed as it was saved. Files changed since are not in it: deploy the latest to include them.`,
    )
  }

  // Version lock check, on the version that goes out. The row is handed to
  // the prepare below rather than read twice — the lock and the IR are two
  // questions about one row.
  // Another workflow's version is not found (the read is held to this
  // workflow), before anything is said about its lock.
  if (versionId && !version) {
    return { error: 'Version not found', status: 404 }
  }
  if (version?.locked === 1) {
    return { error: VERSION_LOCKED, status: 400 }
  }

  // The raw IR is the only place a v2 workflow's `trigger.cron` still lives;
  // it was removed from the current schema with no deployment-config row to
  // hold it. Seed it once, while loading an old version for deploy.
  // The schedules come from the workflow's Trigger node, not the stored settings.
  const schedules = triggerSchedulesFromIr(version?.ir)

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
  const reportKey = reports && version ? deploymentId : undefined
  // What its picked call targets are live as on this account waits on nothing the prepare does: their
  // ids are in the version read above. Read beside it.
  const storedIr = version ? storedDocument(version.ir) : null
  const [prepared, calls] = await Promise.all([
    prepareWorkflow({
      db,
      workflow,
      organizationId,
      projectId,
      nodeRegistry: input.nodeRegistry,
      versionId,
      // The row read above, the asked version or the newest one, so the
      // prepare reads it no second time. Absent only for a workflow with no
      // version, which the prepare answers itself.
      ...(version && { version: version }),
      ownFiles: true,
      provider: connection.provider,
      connectionId: connection.id,
      deploymentConfig: resolvedConfig.config,
      ...(reports &&
        version &&
        reportKey && {
          deployEnv: {
            [REPORT_URL_VAR]: { value: reports.url, isSecret: false },
            [REPORT_TOKEN_VAR]: {
              value: await signReportToken(reports.secret, {
                organizationId,
                workflowId: workflow.id,
                connectionId,
                versionId: version.id,
                versionNumber: version.version,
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
    ...(version && { versionText: version.ir }),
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
    warnings: [...warnings, ...(reports ? reportWarnings(reports) : [])],
    deploymentId,
    reports: reportKey !== undefined,
  }
}

export function isDeployError(
  result: DeployContext | DeployPrepareError,
): result is DeployPrepareError {
  return 'error' in result
}
