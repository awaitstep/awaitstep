import { storedDocument } from '../lib/version-save.js'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import type { WorkflowCallers, WorkflowEnvVar, WorkflowVersion } from '@awaitstep/db'
import { KIND_LOCKED } from '../lib/kind-lock.js'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import {
  NPM_PACKAGE_NAME_PATTERN,
  NPM_VERSION_RANGE_PATTERN,
  MAX_WORKFLOW_DEPENDENCIES,
  PROJECT_HANDLERS_DIR,
  PROJECT_HANDLERS_PATH,
  hasHandlerModules,
  projectHandlerModules,
  reservedEnvVarIssue,
} from '@awaitstep/ir'
import {
  inheritedWorkspaceRole,
  STILL_DEPLOYED_REASONS,
  workspaceCapabilities,
} from '@awaitstep/ir'
import { wideWorkflow } from '../lib/workflow-row.js'
import { graphHash } from '../lib/graph-hash.js'
import { rolesOf } from '../lib/scope-records.js'
import { apiKeyLevel, apiKeyWorkspaceScopes } from '../middleware/auth.js'
import { keyRefusal } from '../middleware/key-permissions.js'
import { sameLegacyRoute } from '../lib/stored-deploy-config.js'
import type { AppEnv } from '../types.js'

const NO_FACTS = {
  ownLock: false,
  lockedByProject: null,
  isLastWorkspace: false,
  sharedInUse: false,
}
import { stopWorkflowTestSessions } from '../lib/test-sessions.js'
import { shareBodySchema, shareResponse, sharingRecord } from '../lib/sharing.js'
import { CHANGED_MEANWHILE } from '../lib/locks.js'
import { createLogger } from '../lib/logger.js'
import { callerViewer } from '../lib/call-references.js'
import { recordAudit } from '../lib/audit.js'
import { workflowListRecord } from '../lib/list-records.js'
import { liveDeploymentRecords } from '../lib/live-deployments.js'
import {
  isSecretEnvVar,
  maskedWorkflowEnvVars,
  SECRET_MASK,
  workflowRecord,
} from '../lib/workflow-records.js'

const createSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(1000).optional(),
  kind: z.enum(['workflow', 'script']).optional(),
  /** Else the `workspace`/`workspaceId` query parameter, else the project's oldest workspace. */
  workspaceId: z.string().min(1).optional(),
})

const listQuerySchema = paginationQuerySchema.extend({
  kind: z.enum(['workflow', 'script']).optional(),
})

const envVarNamePattern = /^[A-Z][A-Z0-9_]*$/

const envVarSchema = z
  .object({
    name: z
      .string()
      .min(1)
      .max(255)
      .regex(envVarNamePattern, 'Env var name must be uppercase with underscores (e.g. MY_API_KEY)')
      .refine((name) => !reservedEnvVarIssue(name), {
        error: (issue) => reservedEnvVarIssue(String(issue.input)) ?? undefined,
      }),
    value: z.string().max(10_000),
    isSecret: z.boolean().optional(),
  })
  // The editors carry "secret" as a SECRET_ prefix on the name, so a plain
  // variable with that prefix could not be told from a secret and would be
  // renamed by the next save.
  .refine((v) => v.isSecret === true || !v.name.startsWith('SECRET_'), {
    message: 'A name starting with SECRET_ must be a secret',
    path: ['name'],
  })

/** Two variables of one name: the worker could only keep one of them. */
const envVarListSchema = z
  .array(envVarSchema)
  .refine((vars) => new Set(vars.map((v) => v.name)).size === vars.length, {
    message: 'Each variable name can be used once',
  })

// Shared with IR validation and the deployers — see packages/ir/src/dependencies.ts.
const dependenciesSchema = z
  .record(
    z.string().min(1).max(214).regex(NPM_PACKAGE_NAME_PATTERN, 'Invalid npm package name'),
    z
      .string()
      .min(1)
      .max(100)
      .regex(NPM_VERSION_RANGE_PATTERN, 'Invalid version range (e.g. ^1.0.0, ~2.3, latest)'),
  )
  .refine(
    (deps) => Object.keys(deps).length <= MAX_WORKFLOW_DEPENDENCIES,
    `Maximum ${MAX_WORKFLOW_DEPENDENCIES} dependencies`,
  )

const deployConfigSchema = z
  .object({
    route: z
      .object({
        pattern: z.string().min(1).max(255),
        zoneName: z.string().min(1).max(255),
      })
      .optional(),
  })
  .optional()

const updateSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  description: z.string().max(1000).optional(),
  envVars: envVarListSchema.optional(),
  /**
   * The variables as the caller read them (secrets masked, exactly as the API
   * returned them). When given, the write only goes through if they are still
   * what is stored, so one editor cannot silently drop another's changes.
   */
  envVarsBase: z.string().max(1_000_000).optional(),
  triggerCode: z.string().max(50_000).optional(),
  dependencies: dependenciesSchema.optional(),
  deployConfig: deployConfigSchema,
  /** Never accepted: the kind is set at create (or import) and cannot change. */
  kind: z.never({ error: KIND_LOCKED }).optional(),
})

const log = createLogger('workflows')

/**
 * Who calls it, for the warning an answer carries, named only where the
 * caller of this request may see them. Advisory: a read that fails must not
 * stop the delete or the unshare, which callers never block.
 */
async function callersOf(
  c: Context<AppEnv>,
  workflowId: string,
  options?: { otherWorkspacesOnly?: boolean },
): Promise<WorkflowCallers | null> {
  try {
    return await c.get('db').getWorkflowCallers(workflowId, callerViewer(c), options)
  } catch (err) {
    log.warn('A workflow’s callers could not be read', { workflowId, error: err })
    return null
  }
}

export const workflows = new Hono<AppEnv>()

workflows.get('/', zValidator('query', listQuerySchema), async (c) => {
  const db = c.get('db')
  const projectId = c.get('projectId')
  const { cursor, limit, kind } = c.req.valid('query')
  // Without a workspace, only the workspaces the caller can open are listed.
  const result = await db.listWorkflowsWithStatus(
    projectId,
    { cursor, limit },
    { workspaceId: c.get('workspaceId'), kind, visibleTo: c.get('userId') },
  )
  return c.json({
    ...result,
    data: result.data.map((row) => {
      const { sharedByName, sharedBy, sharedAt } = row
      return {
        ...workflowListRecord(row),
        deployedVersion: row.deployedVersion,
        recentRunStatuses: row.recentRunStatuses,
        deployStatus: row.deployStatus,
        deployVersionId: row.deployVersionId,
        lastRunStatus: row.lastRunStatus,
        lastRunAt: row.lastRunAt,
        sharing: sharingRecord({ sharedBy, sharedAt, sharedByName }),
      }
    }),
  })
})

workflows.get('/:id', async (c) => {
  // The whole record, variables and trigger code included: read here, not by every request's scope.
  const workflow = await wideWorkflow(c)
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  return c.json(workflowRecord(workflow))
})

/** The item page's one read: current version, deploys and runs, in one statement. */
workflows.get('/:id/summary', async (c) => {
  const workflow = c.get('workflow')
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const summary = await c.get('db').workflowPageSummary(workflow.id, new Date())
  if (!summary) return c.json({ error: 'Not found' }, 404)
  return c.json(summary)
})

workflows.get('/:id/full', async (c) => {
  const db = c.get('db')
  const scope = c.get('workflow')
  if (!scope) return c.json({ error: 'Not found' }, 404)

  const versionId = c.req.query('version')

  // The record's own columns (variables, trigger code) are read beside the rest.
  const [workflow, liveDeployments, versionsResult, latest, handlerPaths, handlersFile, requested] =
    await Promise.all([
      wideWorkflow(c),
      db.listLiveDeployments(scope.id),
      db.listVersionsByWorkflow(scope.id, { limit: 100 }),
      versionId ? null : db.getLatestVersion(scope.id),
      db.listWorkflowFilePathsUnder(scope.id, PROJECT_HANDLERS_DIR),
      db.getWorkflowFile(scope.id, PROJECT_HANDLERS_PATH),
      versionId ? db.getWorkflowVersion(scope.id, versionId) : null,
    ])
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const versions = versionsResult.data

  // The current version is the highest-numbered one — the row a save builds
  // on — so the graph hash handed out here is the one `POST /versions` checks.
  // An asked version is read held to this workflow: another's is not found.
  const version: WorkflowVersion | null = versionId ? requested : latest

  // A project handlers.ts is the live trigger code: the canvas hydrates it
  // (and its bindings panel reads it) in place of the legacy column. With
  // handler modules the trigger code is not consulted at all, and the
  // canvas learns which queues the project consumes from the file names.
  const handlers = projectHandlerModules(handlerPaths)
  const triggerCode = hasHandlerModules(handlers)
    ? null
    : (handlersFile?.source ?? workflow.triggerCode)

  return c.json({
    workflow: { ...workflowRecord(workflow), triggerCode },
    handlers: {
      modules: hasHandlerModules(handlers),
      consumedQueues: handlers.queues.map((q) => q.queue),
    },
    version,
    /** The save precondition for `version`; null without one. */
    graphHash: version ? graphHash(version.ir) : null,
    versions: versions.map(({ id, version, locked, createdAt }) => ({
      id,
      version,
      locked,
      createdAt,
    })),
    // What is live on each account, newest first.
    liveDeployments: liveDeploymentRecords(liveDeployments),
  })
})

/**
 * An agent's read before it edits: the newest version's graph, parsed, and
 * the hash `POST /versions` checks. Nothing else of the workflow's page.
 */
workflows.get('/:id/graph', async (c) => {
  const scope = c.get('workflow')
  if (!scope) return c.json({ error: 'Not found' }, 404)
  const latest = await c.get('db').getLatestGraph(scope.id)
  return c.json({
    workflow: {
      id: scope.id,
      name: scope.name,
      kind: scope.kind,
      workspaceId: scope.workspaceId,
    },
    version: latest && { id: latest.id, number: latest.version, createdAt: latest.createdAt },
    // Migrated to the current IR, as a save reads it; null for a row that can't be read.
    ir: latest ? storedDocument(latest.ir) : null,
    /** The save precondition; null before the first save. */
    graphHash: latest ? graphHash(latest.ir) : null,
  })
})

workflows.post('/', zValidator('json', createSchema), async (c) => {
  const db = c.get('db')
  const projectId = c.get('projectId')
  const userId = c.get('userId')
  const body = c.req.valid('json')

  // A workspace key builds in the workspaces it reaches only; one named in
  // the body outside its set is as hidden to it as one its creator cannot open.
  if (
    apiKeyLevel(c) === 'workspace' &&
    body.workspaceId &&
    !apiKeyWorkspaceScopes(c).includes(body.workspaceId)
  ) {
    return c.json({ error: 'Workspace not found' }, 404)
  }
  // Building needs an Editor in the target workspace. One named in the query
  // was resolved with the caller's role; one named in the body is read here;
  // none means the project's oldest, which the project role alone decides.
  let role = c.get('workspaceRole')
  if (body.workspaceId && body.workspaceId !== c.get('workspaceId')) {
    const target = await db.getWorkspaceIfMember(userId, { id: body.workspaceId })
    if (!target || target.projectId !== projectId)
      return c.json({ error: 'Workspace not found' }, 404)
    role = rolesOf(target).workspaceRole
  } else if (!role) {
    role = inheritedWorkspaceRole(c.get('projectRole'))
  }
  const can = role ? workspaceCapabilities(role, NO_FACTS).edit : null
  if (!can?.allowed) {
    return c.json({ error: can?.reason ?? 'Pick a workspace you can build in' }, 403)
  }

  const workflow = await db.createWorkflow({
    id: nanoid(),
    projectId,
    workspaceId: body.workspaceId ?? c.get('workspaceId') ?? null,
    createdBy: userId,
    name: body.name,
    description: body.description,
    kind: body.kind,
  })
  // The insert itself checks the workspace is the project's.
  if (!workflow) return c.json({ error: 'Workspace not found' }, 404)
  return c.json(workflow, 201)
})

workflows.patch('/:id', zValidator('json', updateSchema), async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('id')
  const { envVars, envVarsBase, triggerCode, dependencies, deployConfig, ...rest } =
    c.req.valid('json')
  const dbData: {
    name?: string
    description?: string
    triggerCode?: string
    dependencies?: string
    deployConfig?: string
  } = { ...rest }
  let envVarList: WorkflowEnvVar[] | undefined
  // The variables as this request read them: the UPDATE only writes while they are still stored.
  let guard: { storedEnvVars: string | null } | undefined
  if (envVars !== undefined) {
    // Only a change to the variables reads the stored ones it is judged against.
    const current = await wideWorkflow(c)
    if (!current) return c.json({ error: 'Not found' }, 404)
    if (
      envVarsBase !== undefined &&
      envVarsBase !== (maskedWorkflowEnvVars(current.envVars) ?? '')
    ) {
      return c.json({ error: CHANGED_MEANWHILE }, 409)
    }
    // Merge masked secrets with existing decrypted values
    const existing = await db.decodeWorkflowEnvVars(current)
    const existingByName = new Map(existing.map((v) => [v.name, v]))
    // The mask only ever stands for a stored secret of that name, sent as a
    // secret. Anything else (a renamed secret, one never stored, or the mask
    // sent as a plain value) would save the mask itself as the value, so it is
    // refused instead.
    const secretByName = new Map(existing.map((v) => [v.name, isSecretEnvVar(v)]))
    const orphan = envVars.find(
      (v) =>
        v.value === SECRET_MASK &&
        !(secretByName.get(v.name) && (v.isSecret === true || v.name.startsWith('SECRET_'))),
    )
    if (orphan) {
      return c.json(
        {
          error: `Enter a value for ${orphan.name}. There is no saved secret of that name to keep.`,
        },
        400,
      )
    }
    envVarList = envVars.map((v) => {
      if (v.value === SECRET_MASK) {
        const prev = existingByName.get(v.name)
        if (prev) return { name: v.name, value: prev.value, isSecret: true }
      }
      return { name: v.name, value: v.value, isSecret: v.isSecret ?? false }
    })
    if (envVarsBase !== undefined) guard = { storedEnvVars: current.envVars ?? null }
  }
  if (triggerCode !== undefined) {
    dbData.triggerCode = triggerCode
  }
  if (dependencies !== undefined) {
    dbData.dependencies = JSON.stringify(dependencies)
  }
  if (deployConfig !== undefined) {
    // The legacy route ships with every deploy to an account with no settings
    // stored, so changing it takes what changing those settings takes. A key
    // that may only write never writes it: the same route sent back, as a save
    // of the whole workflow does, is left out rather than judged and written.
    const refused = keyRefusal(c, ['workflows', 'deploy'])
    if (refused) {
      const current = await wideWorkflow(c)
      if (!current) return c.json({ error: 'Not found' }, 404)
      if (!sameLegacyRoute(current.deployConfig, deployConfig)) {
        return c.json({ error: refused }, 403)
      }
    } else {
      dbData.deployConfig = JSON.stringify(deployConfig)
    }
  }
  // One statement for every field, the variables with the rest, so a save is whole or not at all.
  const updated = await db.updateWorkflow(
    workflowId,
    { ...dbData, ...(envVarList && { envVarList }) },
    guard,
  )
  if (!updated) {
    return guard ? c.json({ error: CHANGED_MEANWHILE }, 409) : c.json({ error: 'Not found' }, 404)
  }
  return c.json(workflowRecord(updated))
})

/**
 * The "Shared to project" switch: on keeps the first sharer; both ways are
 * idempotent. The write holds to the workspace the `share` gate judged, so a
 * move landing between the two is refused rather than shared over.
 */
workflows.put('/:id/share', zValidator('json', shareBodySchema), async (c) => {
  const workflow = c.get('workflow')!
  const { shared } = c.req.valid('json')
  const db = c.get('db')
  // Unsharing breaks the callers in other workspaces only; this one still calls
  // it, so an agent is told whose next deploy it breaks. The call rows don't
  // follow the share, so the read runs beside the write. Already unshared,
  // nothing breaks now.
  const [broken, row] = await Promise.all([
    !shared && workflow.sharedAt !== null
      ? callersOf(c, workflow.id, { otherWorkspacesOnly: true })
      : null,
    db.setWorkflowShared(workflow.id, workflow.workspaceId, c.get('userId'), shared),
  ])
  if (!row) return c.json({ error: CHANGED_MEANWHILE }, 409)
  if (row.changed) {
    await recordAudit(c, {
      event: shared ? 'workflow.share' : 'workflow.unshare',
      facts: { name: workflow.name },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })
  }
  return c.json({
    ...shareResponse(row),
    ...(row.changed && broken && broken.count > 0 && { brokenCallers: broken }),
  })
})

/** Why Delete is refused; the dashboard names each locked version. */
const DELETE_LOCKED = 'A live version is locked. Unlock it in the dashboard before deleting.'

/** A refused delete leaves a row in the audit log, as a blocked project or workspace delete does. */
async function refuseLockedDelete(c: Context<AppEnv>, workflowId: string) {
  const workflow = c.get('workflow')
  await recordAudit(c, {
    event: 'workflow.delete.blocked',
    facts: { name: workflow?.name ?? workflowId, reason: 'A live version is locked' },
    projectId: workflow?.projectId ?? c.get('projectId'),
    workspaceId: workflow?.workspaceId ?? c.get('workspaceId'),
  })
  return c.json({ error: DELETE_LOCKED }, 400)
}

/**
 * Its rows go with it, deploys and all: deleted while deployed, its Worker would go on running, and
 * billing its account, with nothing left here that knows of it.
 */
async function refuseDeployedDelete(c: Context<AppEnv>, workflowId: string) {
  const workflow = c.get('workflow')
  await recordAudit(c, {
    event: 'workflow.delete.blocked',
    facts: { name: workflow?.name ?? workflowId, reason: 'It is still deployed' },
    projectId: workflow?.projectId ?? c.get('projectId'),
    workspaceId: workflow?.workspaceId ?? c.get('workspaceId'),
  })
  return c.json({ error: STILL_DEPLOYED_REASONS.workflow }, 409)
}

workflows.delete('/:id', async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('id')

  // With test sessions to stop, read first so a refusal leaves them running.
  // The conditional delete below repeats both checks in its own statement, so
  // a lock set or a deploy started in between still refuses the delete; only
  // then have the sessions been stopped. With none to stop, the delete's own
  // answer is the only read beside who calls it, which has to come before the
  // delete takes those rows with it: whose next deploy breaks.
  const runner = c.get('testSessionRunner')
  let broken: WorkflowCallers | null
  if (runner) {
    const [block, callers] = await Promise.all([
      db.getWorkflowDeleteBlock(workflowId),
      callersOf(c, workflowId),
    ])
    broken = callers
    if (block === 'locked') return refuseLockedDelete(c, workflowId)
    if (block === 'deployed') return refuseDeployedDelete(c, workflowId)

    // Every session for this workflow, not just the caller's: a colleague's
    // container would otherwise keep running with no route left to stop it —
    // their session answers 404 once the workflow is gone, while still
    // holding their concurrency slot.
    await stopWorkflowTestSessions(
      { db, runner, limits: c.get('testSessionLimits') },
      workflowId,
      'Workflow deleted',
    )
  } else {
    broken = await callersOf(c, workflowId)
  }

  const outcome = await db.deleteWorkflow(workflowId)
  if (outcome === 'locked') return refuseLockedDelete(c, workflowId)
  if (outcome === 'deployed') return refuseDeployedDelete(c, workflowId)
  // Another delete won; there is nothing left to report as deleted.
  if (outcome === 'missing') return c.json({ error: 'Not found' }, 404)
  const workflow = c.get('workflow')
  await recordAudit(c, {
    event: 'workflow.delete',
    facts: { name: workflow?.name ?? workflowId },
    projectId: workflow?.projectId ?? c.get('projectId'),
    workspaceId: workflow?.workspaceId ?? c.get('workspaceId'),
  })
  return c.json({ ok: true, ...(broken && broken.count > 0 && { brokenCallers: broken }) })
})
