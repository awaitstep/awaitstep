import { Hono } from 'hono'
import { z } from 'zod'
import type {
  MoveItemList,
  MoveTargets,
  NewWorkspaceInherits,
  ProjectGeneral,
  ProjectRemoval,
  ProjectWelcome,
  WorkspaceGeneral,
  WorkspaceItemList,
  WorkspaceWelcome,
} from '@awaitstep/ir'
import { WORKSPACE_ITEM_FILTERS } from '@awaitstep/db'
import { paginationQuerySchema } from '../lib/pagination.js'
import { forSession, workspacePersonRecord } from '../lib/scope-records.js'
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

export const workspacePages = new Hono<AppEnv>()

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
