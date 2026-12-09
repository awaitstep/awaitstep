import { Hono } from 'hono'
import { z } from 'zod'
import { nanoid } from 'nanoid'
import {
  ACCESS_REASONS,
  STILL_DEPLOYED_REASONS,
  WORKSPACE_COLOURS,
  slugify,
  workspaceCapabilities,
} from '@awaitstep/ir'
import { isUniqueViolation } from '@awaitstep/db'
import { zValidator } from '../lib/validation.js'
import { apiKeyLevel, isSession } from '../middleware/auth.js'
import { CHANGED_MEANWHILE, lockBodySchema, lockResponse } from '../lib/locks.js'
import { sharedItemRecord, sharedListQuerySchema } from '../lib/sharing.js'
import {
  FOR_KEY,
  forSession,
  rolesOf,
  workspaceFaceRecord,
  workspaceRecord,
} from '../lib/scope-records.js'
import { workspaceSlugSchema } from '../lib/slugs.js'
import { recordAudit } from '../lib/audit.js'
import type { AppEnv } from '../types.js'

const colourSchema = z.enum(WORKSPACE_COLOURS)

const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(255),
  /** Defaults to the name, slugified. */
  slug: workspaceSlugSchema.optional(),
  description: z.string().max(1000).optional(),
  colour: colourSchema.optional(),
  /** "Who can get in → choose people": people in the organization, each with a role here. */
  members: z
    .array(z.object({ userId: z.string().min(1), role: z.enum(['admin', 'editor', 'viewer']) }))
    .max(100)
    .optional(),
})

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  slug: workspaceSlugSchema.optional(),
  description: z.string().max(1000).nullable().optional(),
  colour: colourSchema.optional(),
})

const moveWorkflowsSchema = z.object({
  workflowIds: z.array(z.string().min(1)).min(1).max(100),
  targetWorkspaceId: z.string().min(1),
})

// Who may create, rename, delete or move: the router's capability gates.
export const workspaces = new Hono<AppEnv>()

const SLUG_TAKEN = 'Another workspace in this project already uses that URL'

workspaces.get('/', async (c) => {
  const audience = isSession(c) ? forSession(c.get('userId'), c.get('orgRole')) : FOR_KEY
  // The roster is read only for a reader who is sent it, with the addresses they may see.
  const people = !audience.withMembers ? 'none' : audience.withEmails ? 'addressed' : 'named'
  const rows = await c
    .get('db')
    .listWorkspacesByProject(c.get('projectId'), c.get('userId'), people)
  return c.json({ data: rows.map((row) => workspaceRecord(row, audience)) })
})

workspaces.post('/', zValidator('json', createWorkspaceSchema), async (c) => {
  const body = c.req.valid('json')
  // A slug made from the name fails the same way a given one would: empty
  // ("needs a letter or digit") or a page's ("taken by a page").
  const derived = body.slug === undefined
  const parsed = workspaceSlugSchema.safeParse(body.slug ?? slugify(body.name))
  if (!parsed.success) {
    const message =
      derived && !slugify(body.name)
        ? 'The name needs at least one letter or number'
        : (parsed.error.issues[0]?.message ?? 'Invalid URL')
    return c.json(
      {
        error: 'Validation failed',
        details: [{ path: derived ? 'name' : 'slug', message }],
      },
      422,
    )
  }
  const db = c.get('db')
  const members = [...new Map((body.members ?? []).map((m) => [m.userId, m])).values()]
  // Who can get in is a person's decision: a key creates the workspace, not its roster.
  if (members.length > 0 && !isSession(c)) {
    return c.json({ error: 'An API key cannot add people to a workspace' }, 403)
  }
  try {
    const workspace = await db.createWorkspace(
      {
        id: nanoid(),
        projectId: c.get('projectId'),
        name: body.name,
        slug: parsed.data,
        description: body.description?.trim() || null,
        colour: body.colour,
        createdBy: c.get('userId'),
      },
      members,
    )
    if (workspace) return c.json(workspace, 201)
    // Nothing was written: the slug is taken, or someone named is not in the
    // organization (counted in the insert itself). One read tells which.
    if (members.length > 0) {
      const userIds = members.map((m) => m.userId)
      const check = await db.checkInOrganization(c.get('organizationId'), { userIds })
      if (check.users !== userIds.length) {
        return c.json({ error: 'Everyone you add must already be in the organization' }, 409)
      }
    }
    return c.json({ error: SLUG_TAKEN }, 409)
  } catch (error) {
    // Two creates racing past the statement's own check meet the unique index.
    if (isUniqueViolation(error)) return c.json({ error: SLUG_TAKEN }, 409)
    throw error
  }
})

/** The workspace Overview: counts, the day's runs, people, failing items, recent runs and shares, one statement. */
workspaces.get('/:id/overview', async (c) => {
  const overview = await c.get('db').workspacePageOverview(c.get('workspaceId')!, new Date())
  if (!overview) return c.json({ error: 'Not found' }, 404)
  const audience = forSession(c.get('userId'), c.get('orgRole'))
  return c.json({
    ...overview,
    people: overview.people.map((row) => workspaceFaceRecord(row, audience)),
  })
})

workspaces.get('/:id/settings-counts', async (c) => {
  const counts = await c
    .get('db')
    .workspaceSettingsCounts(c.get('workspaceId')!, new Date().toISOString())
  if (!counts) return c.json({ error: 'Not found' }, 404)
  return c.json(counts)
})

workspaces.get('/:id', async (c) => {
  const workspace = await c.get('db').getWorkspaceById(c.get('workspaceId')!)
  if (!workspace) return c.json({ error: 'Not found' }, 404)
  return c.json({
    id: workspace.id,
    projectId: workspace.projectId,
    slug: workspace.slug,
    name: workspace.name,
    description: workspace.description,
    colour: workspace.colour,
    createdBy: workspace.createdBy,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  })
})

workspaces.patch('/:id', zValidator('json', updateWorkspaceSchema), async (c) => {
  const body = c.req.valid('json')
  // Only the default workspace takes it up; the statement checks that.
  const fromName = body.name === undefined ? undefined : slugify(body.name)
  const slugFromName =
    body.slug === undefined && fromName && workspaceSlugSchema.safeParse(fromName).success
      ? fromName
      : undefined
  const db = c.get('db')
  const id = c.get('workspaceId')!
  const description = body.description === undefined ? undefined : body.description?.trim() || null
  try {
    let updated
    try {
      updated = await db.updateWorkspace(id, { ...body, slugFromName, description })
    } catch (error) {
      // A create racing past the statement's check takes the derived slug; a rename must not fail on it.
      if (!(slugFromName && isUniqueViolation(error))) throw error
      updated = await db.updateWorkspace(id, { ...body, description })
    }
    if (!updated) {
      // requireWorkspace found the row a moment ago, so a miss is the slug check.
      if (body.slug !== undefined) return c.json({ error: SLUG_TAKEN }, 409)
      return c.json({ error: 'Not found' }, 404)
    }
    return c.json(updated)
  } catch (error) {
    if (isUniqueViolation(error)) return c.json({ error: SLUG_TAKEN }, 409)
    throw error
  }
})

workspaces.delete('/:id', async (c) => {
  const db = c.get('db')
  const id = c.get('workspaceId')!
  // Recorded at the project: the workspace it would name is gone or stays as it was.
  const audited = { facts: { name: c.get('workspaceName') ?? id }, projectId: c.get('projectId') }
  // Locks, "not the last" and "nothing in it still deployed" are checked in the statement; only a refusal reads why.
  if (await db.deleteWorkspaceUnlessBlocked(id)) {
    await recordAudit(c, { event: 'workspace.delete', ...audited })
    return c.json({ ok: true })
  }
  const locks = await db.getWorkspaceLocks(id)
  if (!locks) return c.json({ error: 'Not found' }, 404)
  // Nothing calls across workspaces until the Call Workflow node links callers (D-B6-3).
  const can = workspaceCapabilities(c.get('workspaceRole')!, { ...locks, sharedInUse: false })
  const reason =
    can.delete.reason ??
    (locks.stillDeployed > 0
      ? STILL_DEPLOYED_REASONS.inside(locks.stillDeployed)
      : CHANGED_MEANWHILE)
  await recordAudit(c, {
    event: 'workspace.delete.blocked',
    ...audited,
    facts: { ...audited.facts, reason },
  })
  return c.json({ error: reason }, 409)
})

/** "Shared with Sales": what the project's other workspaces shared, read-only here. */
workspaces.get('/:id/shared', zValidator('query', sharedListQuerySchema), async (c) => {
  const { cursor, limit, kind } = c.req.valid('query')
  const page = await c.get('db').listSharedWorkflows(
    {
      projectId: c.get('projectId'),
      organizationId: c.get('organizationId'),
      viewer: c.get('userId'),
      exceptWorkspaceId: c.get('workspaceId')!,
      kind,
    },
    { cursor, limit },
  )
  // A workspace key opens its own workspaces only, which this list leaves out.
  const opens = apiKeyLevel(c) !== 'workspace'
  return c.json({
    ...page,
    data: page.data.map((row) => sharedItemRecord(row, 'workspace', opens)),
  })
})

/**
 * Turns the workspace's own deletion lock on or off. While its project is
 * locked the project's lock decides, and the switch is refused.
 */
workspaces.put('/:id/lock', zValidator('json', lockBodySchema), async (c) => {
  const db = c.get('db')
  const id = c.get('workspaceId')!
  const { locked } = c.req.valid('json')
  const row = await db.setWorkspaceLock(id, c.get('userId'), locked)
  if (row) {
    if (row.changed) {
      await recordAudit(c, {
        event: locked ? 'workspace.lock' : 'workspace.unlock',
        facts: { name: c.get('workspaceName') ?? id },
        projectId: c.get('projectId'),
        workspaceId: id,
      })
    }
    return c.json(lockResponse(row))
  }
  const locks = await db.getWorkspaceLocks(id)
  if (!locks) return c.json({ error: 'Not found' }, 404)
  const reason = locks.lockedByProject
    ? ACCESS_REASONS.lockedBy(locks.lockedByProject)
    : CHANGED_MEANWHILE
  return c.json({ error: reason }, 409)
})

/**
 * Moves workflows to another workspace of the same project. A target that
 * is not this project's is not found; ids that are not in this workspace
 * move nothing, and the response lists what did.
 */
workspaces.post('/:id/move-workflows', zValidator('json', moveWorkflowsSchema), async (c) => {
  const db = c.get('db')
  const { workflowIds, targetWorkspaceId } = c.req.valid('json')
  const workspaceId = c.get('workspaceId')!
  if (targetWorkspaceId === workspaceId) {
    return c.json({ error: 'The workflows are already in this workspace' }, 400)
  }
  // One statement moves them and checks the target itself: that it is this
  // project's, and that the caller may build there (moving workflows into a
  // workspace is building in it). Nothing is read first.
  const userId = c.get('userId')
  const moved = await db.moveWorkflowsToWorkspace(
    workspaceId,
    targetWorkspaceId,
    workflowIds,
    userId,
  )
  if (moved.length === 0) {
    // Nothing moved. Only now is the target read, to say why: one the caller
    // cannot open is not found, one they cannot build in is refused, and
    // otherwise none of the ids is in this workspace.
    const target = await db.getWorkspaceIfMember(userId, { id: targetWorkspaceId })
    if (!target || target.projectId !== c.get('projectId')) {
      return c.json({ error: 'Target workspace not found' }, 404)
    }
    const can = workspaceCapabilities(rolesOf(target).workspaceRole!, {
      ownLock: false,
      lockedByProject: null,
      isLastWorkspace: false,
      sharedInUse: false,
    }).edit
    if (!can.allowed) return c.json({ error: can.reason }, 403)
    return c.json({ moved: [] })
  }
  await recordAudit(
    c,
    ...moved.map((workflow) => ({
      event: 'workflow.move' as const,
      facts: { name: workflow.name, place: workflow.movedTo },
      projectId: c.get('projectId'),
      workspaceId,
    })),
  )
  return c.json({ moved: moved.map((workflow) => workflow.id) })
})
