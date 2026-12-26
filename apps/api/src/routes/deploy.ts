import { Hono, type Context } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import type { DeployResult, DeployConfigResponse } from '@awaitstep/codegen'
import type { DeployConfigLookup, TakedownTarget, WorkflowScope } from '@awaitstep/db'
import { projectCapabilities, UNLOCKED_PROJECT } from '@awaitstep/ir'
import type { AppEnv } from '../types.js'
import { isSession } from '../middleware/auth.js'
import { recordAudit } from '../lib/audit.js'
import { deploymentPageRecord } from '../lib/list-records.js'
import { runDetailRecord } from '../lib/run-records.js'
import { callFunction } from './function-call.js'
import {
  callBody,
  MAX_RUN_PAYLOAD_BYTES,
  refusalResponse,
  runStartDeps,
  startWorkflowRun,
  type RunPayload,
} from '../lib/run-start.js'
import { withFreshInstanceId } from '../lib/run-request.js'
import { resolveProvider } from '../lib/provider-resolver.js'
import {
  layerDeploymentConfig,
  ownDeploymentConfig,
  previewDeploymentConfig,
  savedDeploymentConfig,
  storedDeployConfig,
} from '../lib/stored-deploy-config.js'
import { deployPreview } from '../lib/deploy-preview.js'
import { triggerSchedulesFromIr } from '../lib/schedule-config.js'
import {
  prepareDeploy,
  isDeployError,
  CONNECTION_NOT_SERVING,
  DEPLOY_OVERTAKEN,
} from '../lib/deploy-prepare.js'
import { CHANGED_MEANWHILE } from '../lib/locks.js'
import { createDeployRecord, runDeploy } from '../lib/deploy-run.js'
import { keyRefusal } from '../middleware/key-permissions.js'
import { deployConnections } from '../lib/connection-fields.js'
import { readCredentials } from '../lib/connection-token.js'
import { createLogger } from '../lib/logger.js'
import { liveDeploymentRecords } from '../lib/live-deployments.js'

const log = createLogger('deploy')

export { unexpectedDeployFailure } from '../lib/deploy-run.js'

const deploySchema = z.object({
  connectionId: z.string().min(1),
  versionId: z.string().min(1).optional(),
  /** Settings for this deploy, laid over the ones saved for the account. */
  config: z.record(z.string(), z.unknown()).optional(),
  /** Keep this deploy's settings as the account's, once it succeeds. */
  saveConfig: z.boolean().optional(),
})

const triggerSchema = z.object({
  connectionId: z.string().min(1),
  params: z
    .unknown()
    .optional()
    .refine((val) => val === undefined || JSON.stringify(val).length <= MAX_RUN_PAYLOAD_BYTES, {
      message: `Trigger params must be under ${MAX_RUN_PAYLOAD_BYTES / 1024} KB`,
    }),
})

/**
 * A deploy's result as the page reads it: the name runs are found under stays
 * with the row, and the worker's URL on the server (D-8) — the API runs it.
 */
export function deployAnswer(
  result: DeployResult,
  warnings: string[] = [],
): Omit<DeployResult, 'deployedName' | 'url'> & { warnings?: string[] } {
  const {
    deployedName: _stored,
    url: _url,
    warnings: fromProvider = [],
    // Said in the warnings, and kept in the audit log.
    detachedQueues: _detached,
    ...answer
  } = result
  const all = [...warnings, ...fromProvider]
  // Only of a deploy that went out: one that failed has its error to show.
  return result.success && all.length > 0 ? { ...answer, warnings: all } : answer
}

/** A finished deploy's status: only a deploy that broke is the server's fault. */
export function deployStatus(result: DeployResult): 200 | 422 | 429 | 500 {
  if (result.success) return 200
  if (result.busy) return 429
  return result.refused ? 422 : 500
}

/** Why a cancel was refused, by what the deployment's row said. */
export const CANCEL_TOO_LATE = 'It’s already uploading to Cloudflare, so it can’t be stopped now.'
export const CANCEL_FINISHED = 'This deploy has already finished.'
export const CANCEL_INTERRUPTED =
  'This deploy stopped without finishing; there is nothing to cancel.'
/** The `error` of a deploy answered as cancelled. */
export const DEPLOY_CANCELLED = 'Deploy cancelled'

/** The `error` of a deploy refused because this workflow already has one running. */
export const DEPLOY_IN_FLIGHT =
  'This workflow is already deploying. Wait for it to finish, or cancel it on the Deployments tab.'

/**
 * Whether the caller may save the workflow's file changes into a version, as a
 * deploy of the newest version does first. A workspace role that deploys also
 * edits; a key or an agent app's grant holds the two apart, and one that may
 * deploy but not write gets the newest version as it was saved.
 */
function maySaveFiles(c: Context<AppEnv>): boolean {
  return keyRefusal(c, ['workflows', 'write']) === null
}

export const deploy = new Hono<AppEnv>()

deploy.post('/:workflowId/deploy', zValidator('json', deploySchema), async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const body = c.req.valid('json')

  const prepared = await prepareDeploy({
    db: c.get('db'),
    workflow,
    organizationId: c.get('organizationId'),
    projectId: c.get('projectId'),
    connectionId: body.connectionId,
    runReports: c.get('runReports'),
    versionId: body.versionId,
    userId: c.get('userId'),
    saveFiles: maySaveFiles(c),
    nodeRegistry: c.get('nodeRegistry'),
    appName: c.get('appName'),
    deploymentConfig: body.config,
    saveConfig: body.saveConfig === true,
    deployer: c.get('deployer'),
    deployLogging: await c.get('policy').deployLogging(),
  })

  if (isDeployError(prepared)) {
    return c.json({ error: prepared.error, details: prepared.details }, prepared.status as 400)
  }

  // One deploy at a time: the record is made first, and a running deploy (any
  // account, however started) refuses this one before any work begins.
  const started = await createDeployRecord(c, workflow, prepared)
  if (started.busy) {
    return c.json({ error: DEPLOY_IN_FLIGHT, deploymentId: started.busy.deploymentId }, 409)
  }
  if (started.moved) return c.json({ error: DEPLOY_OVERTAKEN }, 409)

  const { deploymentId: id, result } = await runDeploy(c, workflow, prepared)
  // A cancel (from another request, for this one) is an answer, not a fault.
  if (result.cancelled) {
    return c.json({ ...deployAnswer(result), id, error: DEPLOY_CANCELLED }, 409)
  }
  return c.json({ ...deployAnswer(result, prepared.warnings), id }, deployStatus(result))
})

deploy.post('/:workflowId/deploy-stream', zValidator('json', deploySchema), async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const body = c.req.valid('json')

  const prepared = await prepareDeploy({
    db: c.get('db'),
    workflow,
    organizationId: c.get('organizationId'),
    projectId: c.get('projectId'),
    connectionId: body.connectionId,
    runReports: c.get('runReports'),
    versionId: body.versionId,
    userId: c.get('userId'),
    saveFiles: maySaveFiles(c),
    nodeRegistry: c.get('nodeRegistry'),
    appName: c.get('appName'),
    deploymentConfig: body.config,
    saveConfig: body.saveConfig === true,
    deployer: c.get('deployer'),
    deployLogging: await c.get('policy').deployLogging(),
  })

  if (isDeployError(prepared)) {
    return c.json({ error: prepared.error, details: prepared.details }, prepared.status as 400)
  }

  // As `/deploy`, but answered before the stream opens: the record is made
  // first, and a running deploy refuses this one with 409, no stream started.
  const started = await createDeployRecord(c, workflow, prepared)
  if (started.busy) {
    return c.json({ error: DEPLOY_IN_FLIGHT, deploymentId: started.busy.deploymentId }, 409)
  }
  if (started.moved) return c.json({ error: DEPLOY_OVERTAKEN }, 409)

  // Leaving the page doesn't stop the deploy: only a cancel does. The stream
  // carries the deployment's id first, which is what a cancel is asked by.
  return streamSSE(c, async (stream) => {
    let eventId = 0
    const { result } = await runDeploy(c, workflow, prepared, {
      onStarted: async (deploymentId) => {
        await stream.writeSSE({
          id: String(eventId++),
          event: 'started',
          data: JSON.stringify({ deploymentId }),
        })
      },
      onProgress: async (progress) => {
        await stream.writeSSE({
          id: String(eventId++),
          event: 'progress',
          data: JSON.stringify(progress),
        })
      },
    })
    await stream.writeSSE({
      id: String(eventId++),
      event: 'result',
      data: JSON.stringify(deployAnswer(result, prepared.warnings)),
    })
  })
})

/**
 * Asks a running deploy of this workflow to stop. It stops before it uploads:
 * 202 once asked (the deploy's own stream, or its row, says when it ended);
 * 409 once the upload started or the deploy finished; 404 for a deployment
 * that isn't this workflow's.
 */
deploy.post('/:workflowId/deployments/:deploymentId/cancel', async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const userId = c.get('userId') ?? null
  const answer = await c
    .get('db')
    .requestDeploymentCancel(workflow.id, c.req.param('deploymentId'), userId)
  if (answer.outcome === 'not_found') return c.json({ error: 'Not found' }, 404)
  if (answer.outcome === 'uploading') return c.json({ error: CANCEL_TOO_LATE }, 409)
  if (answer.outcome === 'finished') return c.json({ error: CANCEL_FINISHED }, 409)
  if (answer.outcome === 'interrupted') return c.json({ error: CANCEL_INTERRUPTED }, 409)
  // Recorded here, by the request that asked: its actor is the canceller. Only
  // by the ask that stopped it; asking again records nothing more.
  if (answer.asked) {
    await recordAudit(c, {
      event: 'workflow.deploy_cancel',
      facts: {
        name: workflow.name,
        ...(answer.versionNumber !== null && { version: answer.versionNumber }),
      },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })
  }
  return c.json({ status: 'cancelling' as const }, 202)
})

/** The accounts Deploy offers this workflow: its project's, its workspace's (else the project's) default chosen. */
deploy.get('/:workflowId/deploy-connections', async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const db = c.get('db')
  const [rows, deployedWith] = await Promise.all([
    db.listDeployTargets(workflow.projectId, workflow.workspaceId),
    db.listLiveDeployments(workflow.id),
  ])
  return c.json(deployConnections(rows, liveDeploymentRecords(deployedWith)))
})

deploy.get('/:workflowId/deploy-config/:connectionId', async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const connectionId = c.req.param('connectionId')

  // The account and its settings, and the current version whose schedules a
  // deploy writes: read together.
  const [found, deployLogging, version] = await Promise.all([
    db.getDeployConfigFor(connectionId, c.get('organizationId'), workflow.projectId, workflow.id),
    c.get('policy').deployLogging(),
    workflow.currentVersionId
      ? db.getWorkflowVersion(workflow.id, workflow.currentVersionId)
      : null,
  ])
  if (!found) return c.json({ error: 'Connection not found' }, 404)
  if (!found.covered) return c.json({ error: CONNECTION_NOT_SERVING }, 403)

  const adapter = resolveProvider(found.provider, { deployLogging })
  const { config, defaults } = storedDeployConfig(
    adapter,
    workflow.kind,
    found.config,
    found.legacy,
  )
  // What a deploy with no settings of its own would write.
  const deploys = previewDeploymentConfig({
    provider: adapter,
    kind: workflow.kind,
    stored: found.config,
    legacy: found.legacy,
    schedules: triggerSchedulesFromIr(version?.ir),
  })
  const body: DeployConfigResponse = {
    config,
    defaults,
    provider: found.provider,
    preview: adapter.buildDeploymentConfigPreview(deploys),
    uiSchema: adapter.deploymentConfigUiSchema,
  }
  return c.json(body)
})

/** How often a settings save reads again after another save got in first. */
const SETTINGS_SAVE_ATTEMPTS = 3

deploy.put(
  '/:workflowId/deploy-config/:connectionId',
  zValidator(
    'json',
    z.object({
      config: z.record(z.string(), z.unknown()),
    }),
  ),
  async (c) => {
    const db = c.get('db')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    const connectionId = c.req.param('connectionId')
    const organizationId = c.get('organizationId')

    const incoming = c.req.valid('json').config
    const deployLogging = await c.get('policy').deployLogging()
    // Read, merge, store; the store lands only while what was read is still
    // what is there, so two saves at once can't each drop the other's part.
    // A save that lost reads again and merges over the winner's settings.
    let stored: { found: DeployConfigLookup; data: Record<string, unknown> } | null = null
    for (let attempt = 0; attempt < SETTINGS_SAVE_ATTEMPTS && !stored; attempt++) {
      // The account's provider and name, whether it serves the project and the
      // settings already stored on it: one read, the credentials left alone.
      const found = await db.getDeployConfigFor(
        connectionId,
        organizationId,
        workflow.projectId,
        workflow.id,
      )
      if (!found) return c.json({ error: 'Connection not found' }, 404)
      if (!found.covered) return c.json({ error: CONNECTION_NOT_SERVING }, 403)

      const adapter = resolveProvider(found.provider, { deployLogging })
      // The saved settings, else the defaults with the workflow's legacy route.
      const base =
        savedDeploymentConfig(adapter, found.config) ??
        storedDeployConfig(adapter, workflow.kind, null, found.legacy).config
      const parsed = adapter.deploymentConfigSchema.safeParse(layerDeploymentConfig(base, incoming))
      if (!parsed.success) {
        return c.json({ error: 'Invalid deployment config', details: parsed.error }, 422)
      }
      // Logging equal to the install's default is left to it, as a deploy does:
      // saving it would freeze today's default for this workflow.
      const own = ownDeploymentConfig(adapter, parsed.data as Record<string, unknown>)
      const saved = await db.upsertDeploymentConfig({
        id: nanoid(),
        workflowId: workflow.id,
        connectionId,
        provider: found.provider,
        config: JSON.stringify(own),
        updatedBy: c.get('userId'),
        replaces: found.config,
      })
      if (saved) stored = { found, data: own }
    }
    if (!stored) return c.json({ error: CHANGED_MEANWHILE }, 409)
    const { found, data } = stored
    await recordAudit(c, {
      event: 'workflow.deploy_config',
      facts: {
        name: workflow.name,
        provider: found.name,
        bindings: Object.entries(
          (data as { bindings?: Record<string, { resourceId?: string; resourceName?: string }> })
            .bindings ?? {},
        )
          .map(([name, mapping]) => `${name}=${mapping.resourceId ?? mapping.resourceName ?? ''}`)
          .join(', '),
      },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })
    return c.json({ config: data, provider: found.provider })
  },
)

deploy.post(
  '/:workflowId/deploy-config-preview',
  zValidator(
    'json',
    z.object({
      connectionId: z.string().min(1),
      config: z.record(z.string(), z.unknown()),
      versionId: z.string().min(1).optional(),
    }),
  ),
  async (c) => {
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    const body = c.req.valid('json')
    const answer = await deployPreview({
      db: c.get('db'),
      workflow,
      organizationId: c.get('organizationId'),
      projectId: c.get('projectId'),
      connectionId: body.connectionId,
      config: body.config,
      ...(body.versionId && { versionId: body.versionId }),
      deployLogging: c.get('policy').deployLogging(),
    })
    return c.json(answer.body, answer.status)
  },
)

deploy.get('/:workflowId/deployments', zValidator('query', paginationQuerySchema), async (c) => {
  const db = c.get('db')
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const { cursor, limit } = c.req.valid('query')
  const result = await db.listDeploymentsByWorkflow(workflow.id, { cursor, limit })
  return c.json(deploymentPageRecord(result))
})

deploy.post('/:workflowId/trigger', zValidator('json', triggerSchema), async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const { connectionId, params } = c.req.valid('json')
  return startRun(c, workflow, connectionId, async () => ({ params }))
})

/**
 * Starts a run again with the payload the given run was started with, on the
 * account it ran on (the client sends it; the run must have been started there).
 * A function's run is a call, and is called again with the same body.
 */
deploy.post(
  '/:workflowId/runs/:runId/run-again',
  zValidator('json', z.object({ connectionId: z.string().min(1) })),
  async (c) => {
    const db = c.get('db')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)
    const { connectionId } = c.req.valid('json')
    const runId = c.req.param('runId')
    // A function's run is a call: call it again with the body it was sent, as it was typed.
    if (workflow.kind === 'script') {
      return callFunction(c, workflow, connectionId, async () => {
        const row = await db.getRunParams(runId, workflow.id, connectionId)
        if (!row) return null
        return {
          body: callBody(row.params),
          ...(row.contentType && { contentType: row.contentType }),
        }
      })
    }
    return startRun(c, workflow, connectionId, async () => {
      const row = await db.getRunParams(runId, workflow.id, connectionId)
      if (!row) return null
      // Kept with its type (it wasn't sent as JSON): it goes again with that type.
      if (row.contentType) return againAsSent(callBody(row.params), row.contentType)
      const params = row.params === null ? undefined : (JSON.parse(row.params) as unknown)
      // A new instance, so the run doesn't collide with the one it repeats.
      return { params: withFreshInstanceId(params) }
    })
  },
)

/**
 * A kept body sent again with its own type. Text that is JSON is read as the
 * run's params too (a named instance replaced, as for any Run again); other
 * text goes on as it is, for the workflow's own handler.
 */
function againAsSent(body: string, contentType: string): RunPayload {
  let params: unknown
  try {
    params = JSON.parse(body) as unknown
  } catch {
    return { params: undefined, notJson: true, body, contentType }
  }
  const fresh = withFreshInstanceId(params)
  return { params: fresh, body: fresh === params ? body : JSON.stringify(fresh), contentType }
}

/**
 * Starts a run of `workflow` on `connectionId` and answers it as the dashboard
 * reads it: the run (a call, when the workflow's own handler started nothing),
 * or `{ ok: true }` for the built-in send-event body.
 */
async function startRun(
  c: Context<AppEnv>,
  workflow: WorkflowScope,
  connectionId: string,
  readPayload: () => Promise<RunPayload | null>,
) {
  const started = await startWorkflowRun(runStartDeps(c), { workflow, connectionId }, readPayload)
  if (!started.ok) return refusalResponse(c, started)
  if (started.outcome === 'event-sent') return c.json({ ok: true as const })
  return c.json(runDetailRecord(started.run), 201)
}

/** Why Take down is refused: the version live on that account is locked. */
function lockedTakedownRefusal(target: TakedownTarget): string {
  const version =
    target.lockedVersion !== null ? `Version ${target.lockedVersion}` : 'The live version'
  return `${version} is locked on ${target.name}. Unlock it in the dashboard before taking it down.`
}

/** A take down whose provider call threw. */
export const TAKEDOWN_FAILED = 'The take down failed unexpectedly. Try again.'

/** Why a take down never reached the account: what is stored for it can't be read. */
export const UNREADABLE_CREDENTIALS =
  'This account’s saved credentials can’t be read. Add its token again, or remove the deployment here.'

/**
 * The provider's destroy as an answer, never a throw: credentials that can't be read (saved under another
 * encryption key, so they arrive still encrypted) are a failed take down that never reached the account, and
 * a destroy that throws is a failed one too. Either way "remove it here" can then record what was left.
 */
async function destroyWorker(
  adapter: ReturnType<typeof resolveProvider>,
  name: string,
  target: { provider: string; credentials: string },
  kind: string,
): Promise<{ success: boolean; error?: string; unreadable?: true }> {
  const credentials = readCredentials(target.credentials)
  if (credentials === null)
    return { success: false, error: UNREADABLE_CREDENTIALS, unreadable: true }
  try {
    return await adapter.destroy(name, {
      provider: target.provider,
      credentials,
      options: { kind },
    })
  } catch (error) {
    // What it threw may name paths on this server: logged here, never sent, as with a deploy that throws.
    log.error('The provider failed to take a deployment down', error)
    return { success: false, error: TAKEDOWN_FAILED }
  }
}

deploy.post(
  '/:workflowId/takedown',
  zValidator('json', z.object({ connectionId: z.string().min(1), forget: z.boolean().optional() })),
  async (c) => {
    const db = c.get('db')
    const organizationId = c.get('organizationId')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)

    const { connectionId, forget } = c.req.valid('json')
    // Recording a deploy as down with its Worker left running is the project's admins' to decide, and
    // never a key's: it lifts what holds back every delete above the workflow.
    if (forget) {
      const can = isSession(c)
        ? projectCapabilities(c.get('projectRole'), UNLOCKED_PROJECT, c.get('orgRole'))
            .manageSettings
        : { allowed: false, reason: 'Only a person can remove a deployment without taking it down' }
      if (!can.allowed) return c.json({ error: can.reason ?? 'Forbidden' }, 403)
    }

    // Only an account the workflow went out with, as a trigger: with project-owned
    // accounts (23a) any other id in the org may be another project's (security review L1).
    // It also names the version live there and whether that one is locked.
    const target = await db.getTakedownTarget(connectionId, organizationId, workflow.id)
    if (!target) {
      return c.json({ error: 'This workflow isn’t deployed to that account' }, 404)
    }
    // The lock protects what is live there, so it is judged before anything at
    // the provider is touched: a destroy cannot be undone.
    if (target.liveLocked) {
      await recordAudit(c, {
        event: 'workflow.takedown.blocked',
        facts: {
          name: workflow.name,
          version: target.lockedVersion ?? undefined,
          provider: target.name,
          reason: 'Its live version is locked',
        },
        projectId: workflow.projectId,
        workspaceId: workflow.workspaceId,
      })
      return c.json({ error: lockedTakedownRefusal(target) }, 400)
    }

    // Rows written after this (a deploy finishing meanwhile) describe a live worker.
    const startedAt = new Date().toISOString()
    const adapter = resolveProvider(target.provider, {
      templateResolver: c.get('nodeRegistry')?.templateResolver,
    })
    const name = adapter.deploymentName?.(workflow.id) ?? workflow.id
    const result = await destroyWorker(adapter, name, target, workflow.kind)

    // The account may never answer again (closed, or its token gone for good), and what is recorded as
    // live there holds back every delete above it. Asked to, a take down that failed is recorded anyway,
    // saying the Worker was left: only after the provider was tried, so nothing reachable is ever left.
    const forgotten = !result.success && forget === true
    if (!result.success && !forgotten) {
      // Credentials that can't be read are this instance's to fix, not a provider's error to retry.
      return c.json({ success: false, error: result.error }, result.unreadable ? 422 : 500)
    }
    const answer = forgotten ? { success: true, left: true } : result

    // Only this account's rows, through any connection to it, kept as its history: the workflow may still be live
    // on another. The latest saved version (`currentVersionId`) is the editor's.
    // The worker is gone now, so this records it even if a lock was set since
    // the check above: rows saying live with nothing answering would be worse.
    const takenDown = await db.takeDownDeploymentsOnConnection(
      workflow.id,
      connectionId,
      startedAt,
      c.get('userId'),
      { left: forgotten },
    )
    // Another take down already recorded these rows, and its audit row.
    if (!takenDown) return c.json(answer, 200)

    await recordAudit(c, {
      event: forgotten ? 'workflow.takedown.forgotten' : 'workflow.takedown',
      facts: {
        name: workflow.name,
        provider: target.name,
        // What was left and why, so an owner can find it and tell a closed account from a passing error.
        ...(forgotten &&
          (result.unreadable
            ? { worker: name, change: 'Its saved credentials couldn’t be read' }
            : { worker: name, reason: (result.error ?? '').slice(0, 200) || undefined })),
      },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })

    return c.json(answer, 200)
  },
)
