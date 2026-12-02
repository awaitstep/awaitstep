import { Hono } from 'hono'
import type { DefaultAccount, ProjectAccountsPage } from '@awaitstep/ir'
import { addableAccount, orgAccountCard, projectAccount } from '../lib/account-records.js'
import { accountSuffixOf } from '../lib/connection-fields.js'
import { namePaginationQuerySchema, paginationQuerySchema } from '../lib/pagination.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// The accounts pages and their dialogs, one route per use. Session only, like
// the pages they sit under (`/org-page`, `/projects/:id/page`, `/workspaces/:id/page`).

const NOT_FOUND = { error: 'Not found' }

export const orgAccountPages = new Hono<AppEnv>()

orgAccountPages.get('/accounts', zValidator('query', paginationQuerySchema), async (c) => {
  const { data, nextCursor } = await c.get('db').listConnections(c.get('organizationId'), {
    ...c.req.valid('query'),
    visibleTo: { userId: c.get('userId') },
  })
  return c.json({ data: data.map(orgAccountCard), nextCursor })
})

export const projectAccountPages = new Hono<AppEnv>()

const byName = zValidator('query', namePaginationQuerySchema)

projectAccountPages.get('/:id/page/accounts', byName, async (c) => {
  const { data, nextCursor, totals } = await c
    .get('db')
    .pageProjectAccounts(c.get('projectId'), c.get('userId'), c.req.valid('query'))
  const page: ProjectAccountsPage = { data: data.map(projectAccount), nextCursor, totals }
  return c.json(page)
})

/** Removing an account: the workspaces that go back to the default. */
projectAccountPages.get('/:id/page/accounts/:connectionId/workspaces', async (c) => {
  const data = await c
    .get('db')
    .listAccountWorkspaces(c.get('projectId'), c.req.param('connectionId'), c.get('userId'))
  return c.json({ data })
})

projectAccountPages.get('/:id/page/workspace-accounts', byName, async (c) => {
  const page = await c
    .get('db')
    .pageWorkspaceAccounts(c.get('projectId'), c.get('userId'), c.req.valid('query'))
  return c.json({ data: page.data, nextCursor: page.nextCursor })
})

/** Setting where a workspace deploys. */
projectAccountPages.get('/:id/page/account-options', async (c) =>
  c.json({ data: await c.get('db').listAccountOptions(c.get('projectId')) }),
)

/** Changing the project's default. */
projectAccountPages.get('/:id/page/default-account-options', async (c) =>
  c.json({ data: await c.get('db').listDefaultAccountOptions(c.get('projectId')) }),
)

/** Add connection's list of the organization's accounts. */
projectAccountPages.get('/:id/page/addable-accounts', async (c) => {
  const rows = await c
    .get('db')
    .listAvailableProjectConnections(c.get('projectId'), c.get('organizationId'), c.get('userId'))
  return c.json({ data: rows.map(addableAccount) })
})

/** Project settings: the account it deploys to. */
projectAccountPages.get('/:id/page/default-account', async (c) => {
  const row = await c
    .get('db')
    .getProjectConnectionSummary(c.get('projectId'), c.get('organizationId'), null, c.get('userId'))
  if (!row) return c.json(NOT_FOUND, 404)
  const answer: DefaultAccount = {
    account: row.default && {
      id: row.default.id,
      name: row.default.name,
      accountSuffix: accountSuffixOf(row.default.credentials),
    },
  }
  return c.json(answer)
})

export const workspaceAccountPages = new Hono<AppEnv>()

/** Where the workspace deploys: its settings, and its page before it has workflows. */
workspaceAccountPages.get('/:id/page/account', async (c) => {
  const row = await c
    .get('db')
    .getProjectConnectionSummary(
      c.get('projectId'),
      c.get('organizationId'),
      c.get('workspaceId')!,
      c.get('userId'),
    )
  return row?.workspace ? c.json(row.workspace) : c.json(NOT_FOUND, 404)
})
