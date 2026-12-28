import { Hono, type Context } from 'hono'
import { orgCapabilities, parseKeyPermissions, type KeyTablePage } from '@awaitstep/ir'
import type { KeyListOf } from '@awaitstep/db'
import { paginationQuerySchema } from '../lib/pagination.js'
import { zValidator } from '../lib/validation.js'
import { levelCan } from '../middleware/level.js'
import type { AppEnv } from '../types.js'

// The access keys pages, one route per table. Session only, like the pages they
// sit under (`/org-page`, `/projects/:id/page`, `/workspaces/:id/page`).

const pageQuery = zValidator('query', paginationQuerySchema)

/**
 * One page of one table. A secret's last characters go only to someone who
 * manages keys there; an organization admin alone reads the other places a
 * shared key reaches.
 */
async function keyTable(
  c: Context<AppEnv>,
  of: KeyListOf,
  page: { cursor?: string; limit?: number },
): Promise<KeyTablePage> {
  const orgRole = c.get('orgRole')
  const { data, nextCursor, counts } = await c.get('db').listKeyRows(of, {
    ...page,
    now: new Date().toISOString(),
    viewerId: c.get('userId'),
    everyPlace: orgRole !== null && orgCapabilities(orgRole).manageSettings.allowed,
    // Not read at all for anyone else.
    withSuffix: levelCan(c, 'manageKeys').allowed,
  })
  return {
    data: data.map(({ keySuffix, ...row }) => ({
      ...row,
      ...(keySuffix ? { keySuffix } : {}),
      permissions: parseKeyPermissions(row.permissions) ?? {},
    })),
    nextCursor,
    counts,
  }
}

export const orgKeyPages = new Hono<AppEnv>()

orgKeyPages.get('/keys', pageQuery, async (c) => {
  const organizationId = c.get('organizationId')
  return c.json(await keyTable(c, { list: 'organization', organizationId }, c.req.valid('query')))
})

const MEMBERS_ONLY = { error: 'Only project members can list access keys' }

export const projectKeyPages = new Hono<AppEnv>()

/** The project's members, and the organization's owners and admins (project admins everywhere). */
projectKeyPages.use('/:id/page/keys/*', async (c, next) =>
  c.get('projectRole') ? next() : c.json(MEMBERS_ONLY, 403),
)

projectKeyPages.get('/:id/page/keys/own', pageQuery, async (c) => {
  const projectId = c.get('projectId')
  return c.json(await keyTable(c, { list: 'project', projectId }, c.req.valid('query')))
})

projectKeyPages.get('/:id/page/keys/reaching', pageQuery, async (c) => {
  const projectId = c.get('projectId')
  return c.json(await keyTable(c, { list: 'reaching-project', projectId }, c.req.valid('query')))
})

projectKeyPages.get('/:id/page/keys/workspaces', async (c) => {
  const data = await c.get('db').countApiKeysByWorkspace(c.get('projectId'), c.get('userId'))
  return c.json({ data })
})

const EDITORS_ONLY = { error: 'Only workspace editors can list access keys' }

export const workspaceKeyPages = new Hono<AppEnv>()

workspaceKeyPages.use('/:id/page/keys/*', async (c, next) => {
  const role = c.get('workspaceRole')
  return role && role !== 'viewer' ? next() : c.json(EDITORS_ONLY, 403)
})

const WORKSPACE_TABLES = {
  own: 'workspace',
  shared: 'shared-with-workspace',
  project: 'workspace-project',
} as const

for (const [path, list] of Object.entries(WORKSPACE_TABLES)) {
  workspaceKeyPages.get(`/:id/page/keys/${path}`, pageQuery, async (c) => {
    const workspaceId = c.get('workspaceId')!
    return c.json(await keyTable(c, { list, workspaceId }, c.req.valid('query')))
  })
}
