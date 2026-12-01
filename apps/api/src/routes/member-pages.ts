import { Hono, type Context } from 'hono'
import { isOrgAdmin } from '@awaitstep/ir'
import {
  invitationItem,
  orgMemberItem,
  projectWideMember,
  projectWorkspaceMember,
  workspaceInheritedMember,
  workspaceOwnMember,
} from '../lib/member-records.js'
import { namePaginationQuerySchema, paginationQuerySchema } from '../lib/pagination.js'
import { forSession } from '../lib/scope-records.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// The members pages, one route per list. Session only, like the pages they
// sit under (`/org-page`, `/projects/:id/page`, `/workspaces/:id/page`).

const byName = zValidator('query', namePaginationQuerySchema)

const audienceOf = (c: Context<AppEnv>) => forSession(c.get('userId'), c.get('orgRole'))

export const orgMemberPages = new Hono<AppEnv>()

orgMemberPages.get('/members', byName, async (c) => {
  const orgRole = c.get('orgRole')
  const audience = audienceOf(c)
  const { data, nextCursor } = await c
    .get('db')
    .pageOrgMembers(c.get('organizationId'), c.get('userId'), {
      ...c.req.valid('query'),
      seeAll: orgRole !== null && isOrgAdmin(orgRole),
    })
  return c.json({ data: data.map((row) => orgMemberItem(row, audience)), nextCursor })
})

orgMemberPages.get('/invitations', zValidator('query', paginationQuerySchema), async (c) => {
  const { data, nextCursor } = await c
    .get('db')
    .pageInvitations(
      c.get('organizationId'),
      c.get('userId'),
      new Date().toISOString(),
      c.req.valid('query'),
    )
  return c.json({ data: data.map(invitationItem), nextCursor })
})

export const projectMemberPages = new Hono<AppEnv>()

projectMemberPages.get('/:id/page/members/whole', byName, async (c) => {
  const audience = audienceOf(c)
  const { data, nextCursor } = await c
    .get('db')
    .pageProjectWide(c.get('projectId'), c.req.valid('query'))
  return c.json({ data: data.map((row) => projectWideMember(row, audience)), nextCursor })
})

projectMemberPages.get('/:id/page/members/workspaces', byName, async (c) => {
  const audience = audienceOf(c)
  const { data, nextCursor } = await c
    .get('db')
    .pageProjectWorkspaceOnly(c.get('projectId'), c.get('userId'), c.req.valid('query'))
  return c.json({ data: data.map((row) => projectWorkspaceMember(row, audience)), nextCursor })
})

export const workspaceMemberPages = new Hono<AppEnv>()

workspaceMemberPages.get('/:id/page/members/own', byName, async (c) => {
  const audience = audienceOf(c)
  const { data, nextCursor } = await c
    .get('db')
    .pageWorkspaceMembers(c.get('workspaceId')!, 'own', c.req.valid('query'))
  return c.json({ data: data.map((row) => workspaceOwnMember(row, audience)), nextCursor })
})

workspaceMemberPages.get('/:id/page/members/inherited', byName, async (c) => {
  const audience = audienceOf(c)
  const { data, nextCursor } = await c
    .get('db')
    .pageWorkspaceMembers(c.get('workspaceId')!, 'inherited', c.req.valid('query'))
  return c.json({ data: data.map((row) => workspaceInheritedMember(row, audience)), nextCursor })
})

/** Removing yourself: whether there is another workspace here to land in. */
workspaceMemberPages.get('/:id/page/members/leaving', async (c) => {
  const opensAnother = await c
    .get('db')
    .opensAnotherWorkspace(c.get('workspaceId')!, c.get('userId'))
  return opensAnother === null
    ? c.json({ error: 'Workspace not found' }, 404)
    : c.json({ opensAnother })
})
