import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import type { WorkflowInProjectAccess, WorkflowScope } from '@awaitstep/db'
import type { AppEnv } from '../types.js'
import { apiKeyLevel, apiKeyProjectScopes, apiKeyWorkspaceScopes, isSession } from './auth.js'
import { applyGrantRows } from './access.js'
import { ORG_KEY_ON_PROJECT } from './key-permissions.js'
import {
  MISSING_PROJECT,
  keyProjectRef,
  keyWorkspaceRef,
  sessionProjectRef,
  workspaceParam,
} from './project.js'

/**
 * Whether a scoped key reaches the workflow: a project-level key by the
 * workflow's project, a workspace-level key by its workspace.
 */
function keyReaches(c: Context<AppEnv>, workflow: WorkflowScope): boolean {
  const level = apiKeyLevel(c)
  if (level === 'project') return apiKeyProjectScopes(c).includes(workflow.projectId)
  if (level === 'workspace') return apiKeyWorkspaceScopes(c).includes(workflow.workspaceId)
  return true
}

/**
 * A request for a workflow item: the place it names and the workflow, checked
 * in one statement in place of `requireProject` then `requireWorkflowAccess`,
 * which both stand aside once `workflow` is set. Mounted ahead of them on the
 * same paths. A key addresses its place by its own rules (`keyProjectRef`,
 * `keyWorkspaceRef`), and its set of projects or workspaces rides in the
 * statement: a workflow outside it is not found, as one its creator cannot open.
 */
export const resolveWorkflowScope = createMiddleware<AppEnv>(async (c, next) => {
  const workflowId = c.req.param('workflowId') ?? c.req.param('id')
  if (!workflowId) return c.json({ error: 'Not found' }, 404)
  // Two mounts can match one path (`/x` and `/x/*`): it is resolved once.
  if (c.get('workflow')?.id === workflowId) return next()
  const db = c.get('db')
  const userId = c.get('userId')

  let found: WorkflowInProjectAccess | null
  if (isSession(c)) {
    const ref = sessionProjectRef(c)
    if (!ref) return c.json({ error: MISSING_PROJECT }, 400)
    found = await db.getWorkflowInProject(userId, workflowId, ref, workspaceParam(c))
  } else if (apiKeyLevel(c) === 'workspace') {
    const named = keyWorkspaceRef(c)
    if ('error' in named) return c.json({ error: named.error }, named.status)
    found = await db.getWorkflowForWorkspaceKey(
      userId,
      workflowId,
      apiKeyWorkspaceScopes(c),
      named.ref,
    )
  } else {
    const named = keyProjectRef(c)
    if ('error' in named) return c.json({ error: named.error }, named.status)
    found = await db.getWorkflowInProject(userId, workflowId, named.ref, workspaceParam(c), {
      projectIds: apiKeyProjectScopes(c),
      slug: named.slug,
    })
  }
  if (!found) return c.json({ error: 'Not found' }, 404)

  c.set('projectId', found.project.id)
  c.set('organizationId', found.project.organizationId)
  c.set('projectName', found.project.name)
  if (found.named) {
    c.set('workspace', found.named)
    c.set('workspaceName', found.named.name)
  }
  c.set('workflow', found.workflow)
  c.set('workspaceId', found.workflow.workspaceId)
  applyGrantRows(c, found, true)
  await next()
})

/**
 * A workflow item route: the workflow, read together with the caller's rows
 * in its workspace. One they may not open — a hidden workspace, another
 * project — is not found, and the roles set here are what the capability
 * gates on edit, deploy and run read.
 */
export const requireWorkflowAccess = createMiddleware<AppEnv>(async (c, next) => {
  const workflowId = c.req.param('workflowId') ?? c.req.param('id')
  if (!workflowId) return c.json({ error: 'Not found' }, 404)
  // Already read with its project, in one statement (`resolveWorkflowScope`).
  if (c.get('workflow')?.id === workflowId) return next()

  const found = await c.get('db').getWorkflowForUser(c.get('userId'), workflowId)
  if (
    !found ||
    found.workflow.projectId !== c.get('projectId') ||
    // A scoped key reaches the workflow only if its place is in the key's set.
    !keyReaches(c, found.workflow)
  ) {
    return c.json({ error: 'Not found' }, 404)
  }

  c.set('workflow', found.workflow)
  c.set('workspaceId', found.workflow.workspaceId)
  applyGrantRows(c, found, true)
  await next()
})

/**
 * `POST /run/:workflowId`: the workflow addressed by its id alone, for a
 * project or workspace key — the key's organization and scope set stand in
 * for the project a dashboard route names. One the key's creator can't open,
 * another organization's, or one outside the key's set is not found; an
 * organization key does no workflow work.
 */
export const requireKeyWorkflowAccess = createMiddleware<AppEnv>(async (c, next) => {
  if (isSession(c)) return c.json({ error: 'Use an access key' }, 401)
  if (apiKeyLevel(c) === 'organization') return c.json({ error: ORG_KEY_ON_PROJECT }, 403)
  const workflowId = c.req.param('workflowId')
  if (!workflowId) return c.json({ error: 'Not found' }, 404)

  const found = await c.get('db').getWorkflowForUser(c.get('userId'), workflowId)
  if (
    !found ||
    found.organizationId !== c.get('organizationId') ||
    !keyReaches(c, found.workflow)
  ) {
    return c.json({ error: 'Not found' }, 404)
  }

  c.set('workflow', found.workflow)
  c.set('projectId', found.workflow.projectId)
  c.set('workspaceId', found.workflow.workspaceId)
  applyGrantRows(c, found, true)
  await next()
})

export const requireConnectionAccess = createMiddleware<AppEnv>(async (c, next) => {
  const db = c.get('db')
  const organizationId = c.get('organizationId')
  const connectionId = c.req.param('connectionId') ?? c.req.param('id')

  if (!connectionId) return c.json({ error: 'Not found' }, 404)

  // The organization rides in the WHERE and the credentials stay unread: another
  // organization's row is never decrypted to be turned away.
  const connection = await db.getConnectionPlace(connectionId, organizationId)
  if (!connection) return c.json({ error: 'Not found' }, 404)
  // A project's own account is managed on its page (23a), where deleting one
  // with live workers is refused: the org routes don't reach it.
  if (connection.projectId) {
    return c.json(
      { error: 'This account belongs to a project. Manage it on the project’s Connections page.' },
      404,
    )
  }

  c.set('connection', connection)
  await next()
})
