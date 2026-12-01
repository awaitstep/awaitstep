import { Hono } from 'hono'
import { z } from 'zod'
import { availableSlug, isOrgAdmin, slugify, slugSiblingPrefix } from '@awaitstep/ir'
import type {
  MenuWorkspace,
  MoveItemList,
  MoveOrgOption,
  MoveTargets,
  NewWorkspaceInherits,
  PlaceOption,
  ProjectGeneral,
  ProjectRemoval,
  ProjectWelcome,
  SharedWithItem,
  SwitcherWorkspace,
  WorkspaceCardData,
  WorkspaceGeneral,
  WorkspaceItemList,
  WorkspaceWelcome,
} from '@awaitstep/ir'
import { WORKSPACE_ITEM_FILTERS } from '@awaitstep/db'
import { paginationQuerySchema } from '../lib/pagination.js'
import { forSession, workspacePersonRecord } from '../lib/scope-records.js'
import { personOption, projectCandidate, workspaceCandidate } from '../lib/picker-records.js'
import { slugQuerySchema } from './org-pages.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// What a project's and a workspace's own pages read, one route per section.
// Session only: no API key is mapped here, so these follow the pages.

const NOT_FOUND = { error: 'Not found' }
const now = () => new Date().toISOString()

export const projectPages = new Hono<AppEnv>()

projectPages.get('/:id/page/general', async (c) => {
  const general: ProjectGeneral | null = await c
    .get('db')
    .getProjectGeneral(c.get('projectId'), c.get('userId'))
  return general ? c.json(general) : c.json(NOT_FOUND, 404)
})

/** Only the delete confirmation names them. */
projectPages.get('/:id/page/general/removal', async (c) => {
  const workspaces = await c.get('db').listProjectRemoval(c.get('projectId'), c.get('userId'))
  return c.json({ workspaces } satisfies ProjectRemoval)
})

projectPages.get('/:id/page/welcome', async (c) => {
  const welcome: ProjectWelcome | null = await c
    .get('db')
    .getProjectWelcome(c.get('projectId'), c.get('userId'), now())
  return welcome ? c.json(welcome) : c.json(NOT_FOUND, 404)
})

projectPages.get('/:id/page/new-workspace', async (c) => {
  const inherits: NewWorkspaceInherits | null = await c
    .get('db')
    .getNewWorkspace(c.get('projectId'), now())
  return inherits ? c.json(inherits) : c.json(NOT_FOUND, 404)
})

/** "Choose people now": whoever doesn't already open every workspace. */
projectPages.get('/:id/page/new-workspace/people', async (c) => {
  const orgRole = c.get('orgRole')
  const rows = await c.get('db').listPeopleOptions(c.get('organizationId'), c.get('userId'), {
    seeAll: orgRole !== null && isOrgAdmin(orgRole),
    notInWholeProject: c.get('projectId'),
  })
  const audience = forSession(c.get('userId'), orgRole)
  return c.json({ data: rows.map((row) => personOption(row, audience)) })
})

/** The slug a new workspace named `name` would get; null when the name holds no letter or number. */
projectPages.get('/:id/page/workspace-slug', zValidator('query', slugQuerySchema), async (c) => {
  const base = slugify(c.req.valid('query').name.trim())
  if (!base) return c.json({ slug: null })
  const taken = new Set(
    await c.get('db').listWorkspaceSlugs(c.get('projectId'), slugSiblingPrefix(base)),
  )
  return c.json({ slug: availableSlug('workspace', base, (slug) => taken.has(slug)) })
})

projectPages.get('/:id/page/workspaces', async (c) => {
  const data: WorkspaceCardData[] = await c
    .get('db')
    .listWorkspaceCards(c.get('projectId'), c.get('userId'))
  return c.json({ data })
})

projectPages.get('/:id/page/workspace-switcher', async (c) => {
  const data: SwitcherWorkspace[] = await c
    .get('db')
    .listSwitcherWorkspaces(c.get('projectId'), c.get('userId'))
  return c.json({ data })
})

/** The phone's project menu. */
projectPages.get('/:id/page/menu', async (c) => {
  const data: MenuWorkspace[] = await c
    .get('db')
    .listMenuWorkspaces(c.get('projectId'), c.get('userId'))
  return c.json({ data })
})

/** The workspace picker: create a key, a variable's workspaces, what someone is added to. */
projectPages.get('/:id/page/workspace-options', async (c) => {
  const data: PlaceOption[] = await c
    .get('db')
    .listWorkspaceOptions(c.get('projectId'), c.get('userId'))
  return c.json({ data })
})

projectPages.get('/:id/page/add-people', async (c) => {
  const orgRole = c.get('orgRole')
  const rows = await c.get('db').listProjectCandidates(c.get('projectId'), c.get('userId'), {
    seeAll: orgRole !== null && isOrgAdmin(orgRole),
  })
  const audience = forSession(c.get('userId'), orgRole)
  return c.json({ data: rows.map((row) => projectCandidate(row, audience)) })
})

projectPages.get('/:id/page/move-orgs', async (c) => {
  const data: MoveOrgOption[] = await c.get('db').listMoveOrgs(c.get('projectId'), c.get('userId'))
  return c.json({ data })
})

export const workspacePages = new Hono<AppEnv>()

workspacePages.get('/:id/page/add-people', async (c) => {
  const orgRole = c.get('orgRole')
  const rows = await c.get('db').listWorkspaceCandidates(c.get('workspaceId')!, c.get('userId'), {
    seeAll: orgRole !== null && isOrgAdmin(orgRole),
  })
  const audience = forSession(c.get('userId'), orgRole)
  return c.json({ data: rows.map((row) => workspaceCandidate(row, audience)) })
})

workspacePages.get('/:id/page/general', async (c) => {
  const general: WorkspaceGeneral | null = await c
    .get('db')
    .getWorkspaceGeneral(c.get('workspaceId')!)
  return general ? c.json(general) : c.json(NOT_FOUND, 404)
})

workspacePages.get('/:id/page/welcome', async (c) => {
  const welcome: WorkspaceWelcome | null = await c
    .get('db')
    .getWorkspaceWelcome(c.get('workspaceId')!, now())
  return welcome ? c.json(welcome) : c.json(NOT_FOUND, 404)
})

const itemsQuerySchema = paginationQuerySchema.extend({
  kind: z.enum(['workflow', 'script']),
  filter: z.enum(WORKSPACE_ITEM_FILTERS).default('all'),
})

workspacePages.get('/:id/page/items', zValidator('query', itemsQuerySchema), async (c) => {
  const { kind, filter, cursor, limit } = c.req.valid('query')
  const items: WorkspaceItemList | null = await c
    .get('db')
    .listWorkspaceItems(c.get('workspaceId')!, kind, filter, { cursor, limit })
  return items ? c.json(items) : c.json(NOT_FOUND, 404)
})

/** "Shared with Sales": what the project's other workspaces shared. */
workspacePages.get('/:id/page/shared', zValidator('query', paginationQuerySchema), async (c) => {
  const page = await c.get('db').listSharedWorkflows(
    {
      projectId: c.get('projectId'),
      organizationId: c.get('organizationId'),
      viewer: c.get('userId'),
      exceptWorkspaceId: c.get('workspaceId')!,
    },
    c.req.valid('query'),
  )
  const data: SharedWithItem[] = page.data.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    version: row.deployedVersion,
    from: { slug: row.from.slug, name: row.from.name, colour: row.from.colour },
    canOpen: row.viewerRole !== null,
  }))
  return c.json({ data, nextCursor: page.nextCursor })
})

workspacePages.get('/:id/page/members', async (c) => {
  const page = await c.get('db').getWorkspaceMembersPage(c.get('workspaceId')!, c.get('userId'))
  if (!page) return c.json(NOT_FOUND, 404)
  const audience = forSession(c.get('userId'), c.get('orgRole'))
  return c.json({
    people: page.people.map((row) => workspacePersonRecord(row, audience)),
    hasOtherWorkspaces: page.hasOtherWorkspaces,
  })
})

workspacePages.get('/:id/page/move', async (c) => {
  const targets: MoveTargets | null = await c
    .get('db')
    .getMoveTargets(c.get('workspaceId')!, c.get('userId'))
  return targets ? c.json(targets) : c.json(NOT_FOUND, 404)
})

workspacePages.get(
  '/:id/page/move/items',
  zValidator('query', paginationQuerySchema),
  async (c) => {
    const { cursor, limit } = c.req.valid('query')
    const items: MoveItemList | null = await c
      .get('db')
      .listMoveItems(c.get('workspaceId')!, { cursor, limit })
    return items ? c.json(items) : c.json(NOT_FOUND, 404)
  },
)
