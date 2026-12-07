import { Hono } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import type { WorkflowEnvVar, WorkflowVersion } from '@awaitstep/db'
import { zValidator } from '../lib/validation.js'
import { paginationQuerySchema } from '../lib/pagination.js'
import {
  NPM_PACKAGE_NAME_PATTERN,
  NPM_VERSION_RANGE_PATTERN,
  MAX_WORKFLOW_DEPENDENCIES,
  PROJECT_HANDLERS_PATH,
  hasHandlerModules,
  projectHandlerModules,
  reservedEnvVarIssue,
} from '@awaitstep/ir'
import { inheritedWorkspaceRole, workspaceCapabilities } from '@awaitstep/ir'
import { wideWorkflow } from '../lib/workflow-row.js'
import { unresolvableEnvRefs } from '../lib/env-resolve.js'
import { graphHash } from '../lib/graph-hash.js'
import { rolesOf } from '../lib/scope-records.js'
import { apiKeyLevel, apiKeyWorkspaceScopes } from '../middleware/auth.js'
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
})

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
  const [workflow, liveDeployments, versionsResult, latest, projectFiles, handlersFile, requested] =
    await Promise.all([
      wideWorkflow(c),
      db.listLiveDeployments(scope.id),
      db.listVersionsByWorkflow(scope.id, { limit: 100 }),
      versionId ? null : db.getLatestVersion(scope.id),
      db.listWorkflowFileSummaries(scope.id),
      db.getWorkflowFile(scope.id, PROJECT_HANDLERS_PATH),
      versionId ? db.getWorkflowVersionById(versionId) : null,
    ])
  if (!workflow) return c.json({ error: 'Not found' }, 404)
  const versions = versionsResult.data

  // The current version is the highest-numbered one — the row a save builds
  // on — so the graph hash handed out here is the one `POST /versions` checks.
  let version: WorkflowVersion | null = latest
  if (versionId) {
    version = requested?.workflowId === workflow.id ? requested : null
  }

  // A project handlers.ts is the live trigger code: the canvas hydrates it
  // (and its bindings panel reads it) in place of the legacy column. With
  // handler modules the trigger code is not consulted at all, and the
  // canvas learns which queues the project consumes from the file names.
  const handlers = projectHandlerModules(projectFiles)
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
    dbData.deployConfig = JSON.stringify(deployConfig)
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
  const row = await c
    .get('db')
    .setWorkflowShared(workflow.id, workflow.workspaceId, c.get('userId'), shared)
  if (!row) return c.json({ error: CHANGED_MEANWHILE }, 409)
  if (row.changed) {
    await recordAudit(c, {
      event: shared ? 'workflow.share' : 'workflow.unshare',
      facts: { name: workflow.name },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })
  }
  return c.json(shareResponse(row))
})

workflows.patch(
  '/:id/move',
  zValidator('json', z.object({ targetProjectId: z.string().min(1) })),
  async (c) => {
    const db = c.get('db')
    const organizationId = c.get('organizationId')
    const workflow = c.get('workflow')
    if (!workflow) return c.json({ error: 'Not found' }, 404)

    // A move always crosses a project boundary, so a project- or workspace-
    // scoped key has no legitimate move to make.
    if (apiKeyLevel(c) === 'project' || apiKeyLevel(c) === 'workspace') {
      return c.json(
        { error: 'A project-scoped API key cannot move workflows between projects' },
        403,
      )
    }

    const { targetProjectId } = c.req.valid('json')

    // The target is read with the caller's roles there: moving into a
    // project is a project admin's act, and a hidden one is not found.
    // Beside it, the workflow's own variables: what the move may leave unresolved.
    const [target, moving] = await Promise.all([
      db.getProjectIfMember(c.get('userId'), { id: targetProjectId }),
      wideWorkflow(c),
    ])
    if (!moving) return c.json({ error: 'Not found' }, 404)
    if (!target || target.project.organizationId !== organizationId) {
      return c.json({ error: 'Target project not found' }, 404)
    }
    if (rolesOf(target).projectRole !== 'admin') {
      return c.json({ error: 'Only project admins can move workflows into a project' }, 403)
    }

    if (targetProjectId === workflow.projectId) {
      return c.json({ error: 'Workflow is already in this project' }, 400)
    }

    // Check for env var warnings
    // What the destination cannot supply, judged the way a deploy judges it:
    // one query, both project and org scope, no page limit. Listing the
    // first 100 project variables per reference missed org-level ones and
    // warned about variables that resolve perfectly well.
    const warnings = await unresolvableEnvRefs(db, organizationId, targetProjectId, moving)

    // Into the target's oldest workspace in the same statement: a workflow
    // left in a workspace of its old project would be read and deleted there.
    const updated = await db.moveWorkflowToProject(workflow.id, targetProjectId)
    if (!updated) return c.json({ error: 'Not found' }, 404)
    // Moving decides who can open and deploy it: recorded where it came from.
    await recordAudit(c, {
      event: 'workflow.move',
      facts: { name: workflow.name, place: target.project.name },
      projectId: workflow.projectId,
      workspaceId: workflow.workspaceId,
    })

    return c.json({
      workflow: workflowRecord(updated),
      warnings:
        warnings.length > 0 ? `Missing env vars in target project: ${warnings.join(', ')}` : null,
    })
  },
)

workflows.delete('/:id', async (c) => {
  const db = c.get('db')
  const workflowId = c.req.param('id')

  // Every session for this workflow, not just the caller's: a colleague's
  // container would otherwise keep running with no route left to stop it —
  // their session answers 404 once the workflow is gone, while still
  // holding their concurrency slot.
  const runner = c.get('testSessionRunner')
  if (runner) {
    await stopWorkflowTestSessions(
      { db, runner, limits: c.get('testSessionLimits') },
      workflowId,
      'Workflow deleted',
    )
  }

  await db.deleteWorkflow(workflowId)
  const workflow = c.get('workflow')
  await recordAudit(c, {
    event: 'workflow.delete',
    facts: { name: workflow?.name ?? workflowId },
    projectId: workflow?.projectId ?? c.get('projectId'),
    workspaceId: workflow?.workspaceId ?? c.get('workspaceId'),
  })
  return c.json({ ok: true })
})
