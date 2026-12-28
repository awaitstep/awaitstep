import { Hono } from 'hono'
import { z } from 'zod'
import { availableSlug, isOrgAdmin, slugify, slugSiblingPrefix } from '@awaitstep/ir'
import type {
  BuildPlace,
  HomeProject,
  InvitePlace,
  PlaceOption,
  SwitcherProject,
} from '@awaitstep/ir'
import { paginationQuerySchema } from '../lib/pagination.js'
import { orgAdminOption, personOption } from '../lib/picker-records.js'
import { forSession } from '../lib/scope-records.js'
import { zValidator } from '../lib/validation.js'
import type { AppEnv } from '../types.js'

// What an organization's pages and their dialogs read, one route per use.
// Session only, addressed as `?org=`: no access key is mapped here, so these
// follow the pages.

export const orgPages = new Hono<AppEnv>()

const RECENT_PROJECTS = 10

/** Slugs the browser remembers, latest first, comma-separated. */
const recentSchema = z
  .string()
  .max(2000)
  .default('')
  .transform((value) => value.split(',').filter(Boolean).slice(0, RECENT_PROJECTS))

const homeProjectsSchema = paginationQuerySchema.pick({ cursor: true }).extend({
  search: z.string().trim().max(200).optional(),
  recent: recentSchema,
})

/** The org home's cards. */
orgPages.get('/home-projects', zValidator('query', homeProjectsSchema), async (c) => {
  const page = await c
    .get('db')
    .listHomeProjects(c.get('organizationId'), c.get('userId'), c.req.valid('query'))
  const data: HomeProject[] = page.data
  return c.json({ data, nextCursor: page.nextCursor })
})

/** The project picker: create a key, an account's projects, a variable's projects. */
orgPages.get('/project-options', async (c) => {
  const data: PlaceOption[] = await c
    .get('db')
    .listProjectOptions(c.get('organizationId'), c.get('userId'))
  return c.json({ data })
})

orgPages.get('/project-switcher', async (c) => {
  const data: SwitcherProject[] = await c
    .get('db')
    .listSwitcherProjects(c.get('organizationId'), c.get('userId'))
  return c.json({ data })
})

/** The Assistant's chat over a page: where to build. */
orgPages.get('/build-places', async (c) => {
  const data: BuildPlace[] = await c
    .get('db')
    .listBuildPlaces(c.get('organizationId'), c.get('userId'))
  return c.json({ data })
})

orgPages.get('/invite-places', async (c) => {
  const data: InvitePlace[] = await c
    .get('db')
    .listInvitePlaces(c.get('organizationId'), c.get('userId'))
  return c.json({ data })
})

const landingQuerySchema = z.object({ recent: recentSchema })

/** The project the access keys page links to. */
orgPages.get('/landing-project', zValidator('query', landingQuerySchema), async (c) => {
  const slug = await c
    .get('db')
    .getLandingProject(c.get('organizationId'), c.get('userId'), c.req.valid('query').recent)
  return c.json({ slug })
})

export const slugQuerySchema = z.object({ name: z.string().max(255) })

/** The slug a new project named `name` would get. */
orgPages.get('/project-slug', zValidator('query', slugQuerySchema), async (c) => {
  const base = slugify(c.req.valid('query').name.trim(), 'project')
  const taken = new Set(
    await c
      .get('db')
      .listProjectSlugs(c.get('organizationId'), c.get('userId'), slugSiblingPrefix(base)),
  )
  return c.json({ slug: availableSlug('project', base, (slug) => taken.has(slug)) })
})

/** The access editor's "Add person". */
orgPages.get('/people-options', async (c) => {
  const orgRole = c.get('orgRole')
  const rows = await c.get('db').listPeopleOptions(c.get('organizationId'), c.get('userId'), {
    seeAll: orgRole !== null && isOrgAdmin(orgRole),
  })
  const audience = forSession(c.get('userId'), orgRole)
  return c.json({ data: rows.map((row) => personOption(row, audience)) })
})

/** Who to ask, on a page kept to owners and admins. */
orgPages.get('/admins', async (c) => {
  const rows = await c.get('db').listOrgAdmins(c.get('organizationId'), c.get('userId'))
  const audience = forSession(c.get('userId'), c.get('orgRole'))
  return c.json({ data: rows.map((row) => orgAdminOption(row, audience)) })
})
