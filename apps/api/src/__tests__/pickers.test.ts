import { beforeEach, describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The switchers, pickers and create dialogs, on a real database: who may read
// each, and that a row holds only what that control draws.

const keys = (value: unknown) => Object.keys(value as Record<string, unknown>).sort()
const ORG = (path: string) => `/api/org-page/${path}${path.includes('?') ? '&' : '?'}org=acme`
const PROJECT = (path: string) => `/api/projects/p-101/page/${path}`
const ADD_TO_SALES = '/api/workspaces/ws-sales/page/add-people'

/** Each list, its row's keys, and what each person is told: Eve is a Viewer in Sales, Hal a stranger. */
const LISTS: [path: string, row: string[], eve: number, hal: number][] = [
  [
    ORG('home-projects'),
    [
      'current',
      'description',
      'failing',
      'id',
      'lastRunAt',
      'name',
      'people',
      'slug',
      'workflows',
      'workspaces',
    ],
    200,
    404,
  ],
  [ORG('project-options'), ['id', 'name'], 200, 404],
  [ORG('project-switcher'), ['name', 'slug', 'workspaces'], 200, 404],
  [ORG('invite-places'), ['id', 'name', 'workspaces'], 403, 404],
  [ORG('people-options'), ['email', 'id', 'image', 'name'], 403, 404],
  [ORG('admins'), ['email', 'id', 'image', 'name', 'role'], 200, 404],
  [PROJECT('workspace-options'), ['id', 'name'], 200, 404],
  [
    PROJECT('workspace-switcher'),
    ['colour', 'createdAt', 'functions', 'members', 'name', 'slug', 'workflows'],
    200,
    404,
  ],
  [PROJECT('menu'), ['colour', 'name', 'slug', 'workflows'], 200, 404],
  [
    PROJECT('workspaces'),
    [
      'colour',
      'counts',
      'createdAt',
      'createdByName',
      'description',
      'id',
      'name',
      'people',
      'slug',
    ],
    200,
    404,
  ],
  [PROJECT('add-people'), ['email', 'id', 'image', 'name', 'wide', 'workspaces'], 403, 404],
  [PROJECT('new-workspace/people'), ['email', 'id', 'image', 'name'], 403, 404],
  [ADD_TO_SALES, ['email', 'here', 'id', 'image', 'inProject', 'name', 'workspaces'], 403, 404],
]
const OTHERS: [path: string, eve: number, hal: number][] = [
  [ORG('landing-project?recent=project-202'), 200, 404],
  [ORG('project-slug?name=Ops'), 200, 404],
  [PROJECT('workspace-slug?name=Ops'), 403, 404],
  [PROJECT('move-orgs'), 403, 404],
]

describe('the pickers', () => {
  let h: SqliteApp
  const get = (path: string, as = 'u-ama') => h.app.request(path, h.as(as))
  const read = async (path: string, as?: string) => (await get(path, as)).json()

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
  })

  it.each(LISTS)('answers %s with the fields a row draws', async (path, row) => {
    const { data } = await read(path)
    expect(data.length).toBeGreaterThan(0)
    expect(keys(data[0])).toEqual(row)
  })

  const ACCESS = [...LISTS.map(([path, , eve, hal]) => [path, eve, hal] as const), ...OTHERS]
  it.each(ACCESS)('answers %s by what the viewer may do', async (path, eve, hal) => {
    expect((await get(path)).status).toBe(200)
    expect((await get(path, 'u-eve')).status).toBe(eve)
    expect((await get(path, 'u-hal')).status).toBe(hal)
  })

  it('lists the caller’s own organizations for the switcher', async () => {
    const { data } = await read('/api/orgs/switcher')
    expect(data).toMatchObject([
      { slug: 'acme', role: 'owner' },
      { slug: 'globex', role: 'member' },
    ])
    expect(keys(data[0])).toEqual(['memberCount', 'name', 'projectCount', 'role', 'slug'])
    expect(await read('/api/orgs/switcher', 'u-hal')).toEqual({ data: [] })
  })

  it('keeps emails to owners and admins', async () => {
    const admins = await read(ORG('admins'), 'u-eve')
    expect(admins.data.map((p: { email?: string }) => p.email)).toEqual([undefined, undefined])
    await h.seed.workspaceGrant('ws-ops', 'u-eve', 'admin')
    const pool = await read('/api/workspaces/ws-ops/page/add-people', 'u-eve')
    expect(
      pool.data.filter((p: { email?: string }) => p.email).map((p: { id: string }) => p.id),
    ).toEqual(['u-eve'])
  })

  it('never names the people an admin of one workspace shares no place with', async () => {
    await h.seed.workspaceGrant('ws-ops', 'u-eve', 'admin')
    const { data } = await read('/api/workspaces/ws-ops/page/add-people', 'u-eve')
    expect(data.map((p: { id: string }) => p.id)).not.toContain('u-fay')
  })

  it('says how each person stands to the workspace', async () => {
    const { data } = await read(ADD_TO_SALES)
    const by = Object.fromEntries(data.map((p: { id: string }) => [p.id, p]))
    expect(by['u-ama'].here).toEqual({ role: 'admin', inherited: true })
    expect(by['u-dan'].here).toEqual({ role: 'editor', inherited: true })
    expect(by['u-eve'].here).toEqual({ role: 'viewer', inherited: false })
    expect(by['u-gus']).toMatchObject({ here: null, inProject: true, workspaces: ['Ops'] })
    expect(by['u-fay']).toMatchObject({ here: null, inProject: false, workspaces: [] })
  })

  it('offers a new workspace only people who don’t open every one already', async () => {
    const { data } = await read(PROJECT('new-workspace/people'))
    expect(data.map((p: { id: string }) => p.id)).toEqual(['u-eve', 'u-fay', 'u-gus'])
  })

  it.each([
    [ORG('project-slug?name=Project%20101'), 'project-101-2'],
    [ORG('project-slug?name=Settings'), 'settings-2'],
    [ORG('project-slug?name=!!!'), 'project'],
    [PROJECT('workspace-slug?name=Sales'), 'sales-2'],
    [PROJECT('workspace-slug?name=Fresh'), 'fresh'],
    [PROJECT('workspace-slug?name=!!!'), null],
  ])('steps past taken and reserved slugs: %s', async (path, slug) => {
    expect(await read(path)).toEqual({ slug })
  })

  it('steps past only the slugs of projects the viewer can open', async () => {
    const now = new Date().toISOString()
    await h.db.insert(h.schema.projects).values({
      id: 'p-payroll',
      organizationId: 'org-acme',
      slug: 'payroll',
      name: 'Payroll',
      createdAt: now,
      updatedAt: now,
    })
    expect(await read(ORG('project-slug?name=Payroll'))).toEqual({ slug: 'payroll-2' })
    expect(await read(ORG('project-slug?name=Payroll'), 'u-eve')).toEqual({ slug: 'payroll' })
  })

  it('lands on the latest project still open to the viewer', async () => {
    expect(await read(ORG('landing-project?recent=gone,project-101'))).toEqual({
      slug: 'project-101',
    })
    expect(await read(ORG('landing-project'), 'u-fay')).toEqual({ slug: null })
  })

  it('refuses a home page’s cursor no list made', async () => {
    expect((await get(ORG('home-projects?cursor=junk'))).status).toBe(422)
  })

  it('offers no organization to move to without running another', async () => {
    expect(await read(PROJECT('move-orgs'))).toEqual({ data: [] })
  })

  it('resolves the project the access editor adds someone to', async () => {
    const path = '/api/members/u-eve/access?org=acme'
    expect((await read(`${path}&add=project-101`)).addToProjectId).toBe('p-101')
    expect((await read(`${path}&add=nope`)).addToProjectId).toBeNull()
    expect((await read(path)).addToProjectId).toBeNull()
  })
})
