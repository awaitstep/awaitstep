import type { Context } from 'hono'
import { nanoid } from 'nanoid'
import type { DeployProgressEvent, DeployResult } from '@awaitstep/codegen'
import {
  STALE_DEPLOY_MS,
  type SettledDeploymentStatus,
  type StartDeploymentResult,
  type WorkflowScope,
} from '@awaitstep/db'
import { sharedDeployGroupKey } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'
import type { DeployContext } from './deploy-prepare.js'
import { auditActor, recordAudit } from './audit.js'
import { mayBeSameAccount } from './connection-fields.js'
import { notify } from './notify.js'
import { createLogger } from './logger.js'

const log = createLogger('deploy')

/** How often a running deploy reads its own row for a cancel. */
export const CANCEL_POLL_MS = 2_000

/** What a deploy that crashed inside the provider says: no internals, an id to look it up by. */
export function unexpectedDeployFailure(requestId: string | undefined): string {
  return requestId
    ? `The deploy failed unexpectedly. Error ID ${requestId}.`
    : 'The deploy failed unexpectedly.'
}

export interface DeployRunHooks {
  /** The deployment row exists: its id, before any deploy work starts. */
  onStarted?: (deploymentId: string) => Promise<void>
  onProgress?: (progress: DeployProgressEvent) => Promise<void>
  /** Overrides {@link CANCEL_POLL_MS}; tests only. */
  pollMs?: number
}

/**
 * Creates the deployment row — a deploy records itself as it starts, so the
 * page and a cancel know its id before any deploy work begins. Answers `busy`
 * with the running deploy's id when this workflow already has one in flight,
 * and `moved` when the version was saved over or deleted since the deploy was
 * built from it, without starting anything.
 */
export async function createDeployRecord(
  c: Context<AppEnv>,
  workflow: WorkflowScope,
  prepared: DeployContext,
): Promise<StartDeploymentResult> {
  const db = c.get('db')
  const { deploymentSnapshot } = deploymentConfigSnapshots(prepared)
  return db.startDeployment(
    {
      id: prepared.deploymentId,
      workflowId: workflow.id,
      versionId: prepared.versionId,
      versionNumber: prepared.versionNumber,
      connectionId: prepared.connectionId,
      configSnapshot: deploymentSnapshot,
      createdBy: c.get('userId'),
      libraryVersions: prepared.library,
      reports: prepared.reports,
      ...(prepared.versionText !== undefined && { builtFrom: prepared.versionText }),
    },
    new Date(Date.now() - STALE_DEPLOY_MS).toISOString(),
  )
}

/**
 * A deploy that failed once its upload had begun may have left its Worker on the account: uploaded, then
 * refused at a later step (a domain already in use, a trigger). With no deploy of the workflow live on
 * that account, nothing here could take that Worker down, so it is deleted now. Live on that account,
 * through this connection or another that names it, the Worker there is an earlier deploy's and not this
 * one's to delete: a take down reaches it. Live on another account only, it holds nothing back: a take
 * down there would never reach this one. Answers the result, saying so when the Worker could not be
 * removed.
 */
async function removeWhatAFailedUploadLeft(
  c: Context<AppEnv>,
  workflow: Pick<WorkflowScope, 'id' | 'kind'>,
  prepared: DeployContext,
  result: DeployResult,
): Promise<DeployResult> {
  const { adapter, providerConfig } = prepared
  const name = adapter.deploymentName?.(workflow.id) ?? workflow.id
  try {
    // The Worker goes by the workflow's id on whichever account, so the account decides, not the connection.
    const live = await c.get('db').listCredentialsWhereDeployed(workflow.id)
    if (live.some((stored) => mayBeSameAccount(stored, providerConfig.credentials))) return result
    const removed = await adapter.destroy(name, {
      provider: providerConfig.provider,
      credentials: providerConfig.credentials,
      options: { kind: workflow.kind },
    })
    if (removed.success) return result
    log.error(`Could not remove what failed deploy ${prepared.deploymentId} left: ${removed.error}`)
  } catch (err) {
    log.error(`Could not remove what failed deploy ${prepared.deploymentId} left`, err)
  }
  return {
    ...result,
    error: `${result.error ?? 'Deploy failed'} The Worker "${name}" may still be on the account: deploy again, or delete it in Cloudflare.`,
  }
}

/**
 * Runs an already-recorded deploy end to end: deploys it while watching its
 * row for a cancel, and settles the row with how it ended. A cancel asked for
 * before the upload aborts the provider's work; the upload itself is never
 * interrupted. Never throws for a provider failure — that, a crash inside the
 * provider and a cancel all come back as the result.
 */
export async function runDeploy(
  c: Context<AppEnv>,
  workflow: WorkflowScope,
  prepared: DeployContext,
  hooks: DeployRunHooks = {},
): Promise<{ deploymentId: string; result: DeployResult }> {
  const db = c.get('db')
  const { adapter, bundle, providerConfig } = prepared
  const { configSnapshot } = deploymentConfigSnapshots(prepared)
  const { deploymentId } = prepared

  const controller = new AbortController()
  const stopWatching = watchForCancel(c, deploymentId, controller, hooks.pollMs ?? CANCEL_POLL_MS)

  // The page may already be gone: telling it never decides the deploy.
  await hooks.onStarted?.(deploymentId).catch(() => {})

  let result: DeployResult
  let uploadBegan = false
  try {
    result = await adapter.deploy(bundle, providerConfig, {
      deploymentId,
      onProgress: (progress) => {
        hooks.onProgress?.(progress).catch(() => {})
      },
      signal: controller.signal,
      // The race with a cancel is settled in this one conditional update: it
      // fails when the row already says `cancelling`.
      beforeUpload: async () => {
        uploadBegan = await db.markDeploymentUploading(deploymentId)
        return uploadBegan
      },
    })
  } catch (err) {
    // Adapter contract is to return DeployResult; an uncaught exception is
    // a provider bug. Its text (bundler output, paths, upstream errors) goes
    // to the log; the caller and the deployment row get a generic reason with
    // the request id to find it. The error itself as the data, so the log
    // keeps its stack (the logger serialises a top-level Error only).
    const requestId = c.get('requestId')
    log.error(`Provider deploy threw (request ${requestId ?? '-'}, workflow ${workflow.id})`, err)
    result = { success: false, deploymentId: '', error: unexpectedDeployFailure(requestId) }
  } finally {
    stopWatching()
  }

  const status: SettledDeploymentStatus = result.cancelled
    ? 'cancelled'
    : result.success
      ? 'success'
      : 'failed'
  const settle = (error: string | undefined) =>
    db.settleDeployment(deploymentId, {
      status,
      serviceName: result.deploymentId || '',
      serviceUrl: result.url,
      deployedName: result.deployedName,
      entryClass: result.entryClass,
      error,
      reports: prepared.reports,
      // The settings it went out with, stored with the success itself when
      // the deploy was asked to keep them; otherwise they were for it alone.
      ...(status === 'success' &&
        configSnapshot !== undefined && {
          remember: {
            id: nanoid(),
            provider: prepared.connectionProvider,
            config: configSnapshot,
            updatedBy: c.get('userId'),
          },
        }),
    })
  try {
    await settle(result.error)
    // After the row is settled: while it is on its way, it counts as deployed itself.
    if (status === 'failed' && uploadBegan) {
      const said = result.error
      result = await removeWhatAFailedUploadLeft(c, workflow, prepared, result)
      if (result.error !== said) await settle(result.error)
    }
  } catch (err) {
    // The deploy happened (or didn't) whatever the row says: the caller still
    // gets the result. An unsettled row reads as interrupted once it is stale.
    log.error(`Could not settle deploy ${deploymentId} as ${status}`, err)
  }

  if (status === 'success') {
    await recordAudit(c, {
      event: 'workflow.deploy',
      facts: {
        name: workflow.name,
        version: prepared.versionNumber,
        provider: prepared.connectionName,
        // A consumer was removed from the account: the one lasting record that this deploy did it.
        ...(result.detachedQueues?.length && {
          change: `Detached from queue ${result.detachedQueues.join(', ')}`.slice(0, 300),
        }),
      },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })
    await tellSharedDeploy(c, workflow, prepared.versionNumber)
  }
  // A cancel is recorded by the cancel request: its actor is who asked, not
  // who started the deploy.

  return { deploymentId, result }
}

/**
 * The two config texts a deploy writes: `configSnapshot`, the settings to keep
 * in the reusable deployment-config row (only when the deploy was asked to),
 * and `deploymentSnapshot`, the settings it went out with, with the step
 * manifest of the code actually shipped pinned in — run telemetry joins step
 * labels to nodes through it, and runs started through the API read it.
 */
function deploymentConfigSnapshots(prepared: DeployContext): {
  configSnapshot: string | undefined
  deploymentSnapshot: string
} {
  // The reusable settings leave out what only the default supplied, so the next
  // deploy follows the instance's default when it changes.
  const configSnapshot = prepared.rememberedConfig && JSON.stringify(prepared.rememberedConfig)
  const deploymentSnapshot = JSON.stringify({
    ...(prepared.resolvedDeploymentConfig as Record<string, unknown>),
    ...(prepared.bundle.manifest && { stepManifest: prepared.bundle.manifest }),
  })
  return { configSnapshot, deploymentSnapshot }
}

/**
 * Reads the deploy's row every `pollMs` and aborts `controller` once a cancel
 * was asked for. The row, not memory, carries the cancel, so it reaches the
 * deploy whichever server instance or isolate took the cancel request.
 * Returns the function that stops watching.
 */
function watchForCancel(
  c: Context<AppEnv>,
  deploymentId: string,
  controller: AbortController,
  pollMs: number,
): () => void {
  const db = c.get('db')
  let reading = false
  const timer = setInterval(() => {
    if (reading || controller.signal.aborted) return
    reading = true
    db.readDeploymentStatus(deploymentId)
      .then((status) => {
        if (status === 'cancelling') controller.abort()
      })
      .catch((err: unknown) => {
        // A missed read only delays the cancel to the next one.
        log.warn(`Could not read deploy ${deploymentId} for a cancel`, err)
      })
      .finally(() => {
        reading = false
      })
  }, pollMs)
  return () => clearInterval(timer)
}

/**
 * A workflow shared to its project runs in every workspace of it: a new
 * deploy reaches the admins of the others. Filed at the project — they can't
 * open the workspace it lives in.
 */
async function tellSharedDeploy(
  c: Context<AppEnv>,
  workflow: WorkflowScope,
  version: number,
): Promise<void> {
  if (!workflow.sharedAt || !workflow.workspaceId) return
  await notify(c, {
    event: 'workflow.deploy.shared',
    organizationId: c.get('organizationId'),
    projectId: workflow.projectId,
    // One row a workflow an hour: a loop of deploys counts up instead of burying the Inbox.
    groupKey: sharedDeployGroupKey(workflow.id, new Date()),
    onRepeat: 'fold',
    meta: { person: auditActor(c).actor.actorName, workflow: workflow.name, version },
    recipients: {
      otherWorkspaceAdmins: { projectId: workflow.projectId, workspaceId: workflow.workspaceId },
    },
  })
}
