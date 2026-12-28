import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type Harness,
  d1Harness,
  pgHarness,
  RECENT,
  seed,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// What the switchers, pickers and create dialogs read. Beside the fixture's
// people: Dan is a member of Project 101, Eve a Viewer in Sales, Gus an Editor
// in Ops, Fay in the organization with nothing to open.
async function seedPeople(h: Harness) {
  const s = h.schema
  const at = { createdAt: T0, updatedAt: T0 }
  const people = ['dan', 'eve', 'gus', 'fay']
  await h.db.insert(s.user).values(
    people.map((id) => ({
      id: `u-${id}`,
      name: id[0]!.toUpperCase() + id.slice(1),
      email: `${id}@acme.test`,
      emailVerified: true,
      ...at,
    })),
  )
  await h.db.insert(s.member).values(
    people.map((id) => ({
      id: `m-${id}`,
      userId: `u-${id}`,
      organizationId: 'org-acme',
      role: 'member',
      createdAt: T0,
    })),
  )
  await h.db
    .insert(s.projectMembers)
    .values({ projectId: 'p-101', userId: 'u-dan', role: 'member', createdAt: T0 })
  await h.db.insert(s.workspaceMembers).values([
    { workspaceId: 'ws-sales', userId: 'u-eve', role: 'viewer', createdAt: T0 },
    { workspaceId: 'ws-ops', userId: 'u-gus', role: 'editor', createdAt: T0 },
  ])
}

const names = (rows: { name: string }[]) => rows.map((row) => row.name)

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('the picker reads on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedPeople(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('lists the caller’s organizations with what the switcher says', async () => {
    expect(await h.adapter.listSwitcherOrgs('u-ama')).toEqual([
      { slug: 'acme', name: 'Acme', role: 'owner', projectCount: 2, memberCount: 6 },
      { slug: 'globex', name: 'Globex', role: 'member', projectCount: 0, memberCount: 2 },
    ])
  })

  it('offers only the projects, and their workspaces, the viewer opens', async () => {
    expect(names(await h.adapter.listProjectOptions('org-acme', 'u-ama')).sort()).toEqual([
      'Project 101',
      'Project 202',
    ])
    expect(await h.adapter.listProjectOptions('org-acme', 'u-eve')).toEqual([
      { id: 'p-101', name: 'Project 101' },
    ])
    expect(await h.adapter.listProjectOptions('org-acme', 'u-fay')).toEqual([])
    expect(await h.adapter.listSwitcherProjects('org-acme', 'u-eve')).toEqual([
      {
        slug: 'project-101',
        name: 'Project 101',
        workspaces: [{ slug: 'sales', name: 'Sales' }],
      },
    ])
    expect(await h.adapter.listInvitePlaces('org-acme', 'u-gus')).toEqual([
      { id: 'p-101', name: 'Project 101', workspaces: [{ id: 'ws-ops', name: 'Ops' }] },
    ])
  })

  it('offers an agent app only the places the person opens, with their grant in each', async () => {
    expect(await h.adapter.listConsentPlaces('org-acme', 'u-eve')).toEqual([
      {
        id: 'p-101',
        name: 'Project 101',
        slug: 'project-101',
        projectGrant: null,
        workspaces: [{ id: 'ws-sales', name: 'Sales', slug: 'sales', workspaceGrant: 'viewer' }],
      },
    ])
    expect(await h.adapter.listConsentPlaces('org-acme', 'u-gus')).toEqual([
      expect.objectContaining({
        id: 'p-101',
        workspaces: [{ id: 'ws-ops', name: 'Ops', slug: 'ops', workspaceGrant: 'editor' }],
      }),
    ])
    expect(await h.adapter.listConsentPlaces('org-acme', 'u-fay')).toEqual([])
    expect(await h.adapter.listConsentPlaces('org-globex', 'u-eve')).toEqual([])
  })

  it('lets the Assistant build only in the workspaces the person edits', async () => {
    const places = (org: string, user: string) => h.adapter.listBuildPlaces(org, user)
    // Eve only views Sales; Gus edits Ops; Fay has no project yet.
    expect(await places('org-acme', 'u-eve')).toEqual({ places: [], hasProjects: true })
    expect(await places('org-acme', 'u-gus')).toEqual({
      places: [
        { slug: 'project-101', name: 'Project 101', workspaces: [{ slug: 'ops', name: 'Ops' }] },
      ],
      hasProjects: true,
    })
    const { places: all } = await places('org-acme', 'u-ama')
    expect(all[1]!.workspaces.length).toBeGreaterThan(0)
    expect(await places('org-acme', 'u-fay')).toEqual({ places: [], hasProjects: false })
    expect(await places('org-globex', 'u-gus')).toEqual({ places: [], hasProjects: false })
    // The side menu has the Assistant for those who can, and for someone with no project yet.
    const inMenu = async (user: string) =>
      (await h.adapter.getRailMarkers(user, { id: 'org-acme' }, []))?.assistant
    expect(await inMenu('u-gus')).toBe(true)
    expect(await inMenu('u-eve')).toBe(false)
    expect(await inMenu('u-fay')).toBe(true)
    await h.adapter.assistantSettings.setOff('org-acme', true)
    expect(await inMenu('u-gus')).toBe(false)
    expect(await inMenu('u-fay')).toBe(false)
  })

  it('lands in the first recent project the viewer still opens', async () => {
    const land = (viewer: string, recent: string[]) =>
      h.adapter.getLandingProject('org-acme', viewer, recent)
    expect(await land('u-ama', ['gone', 'project-202', 'project-101'])).toBe('project-202')
    expect(await land('u-ama', ['project-101'])).toBe('project-101')
    expect(await land('u-ama', [])).toMatch(/^project-/)
    expect(await land('u-eve', ['project-202'])).toBe('project-101')
    expect(await land('u-fay', ['project-101'])).toBeNull()
  })

  it('looks past a slug of any length', async () => {
    const slug = 'a-name-far-longer-than-fifty-bytes-as-some-people-do-write'
    await h.db.insert(h.schema.projects).values({
      id: 'p-long',
      organizationId: 'org-acme',
      slug,
      name: 'Long',
      createdAt: T0,
      updatedAt: T0,
    })
    expect(await h.adapter.listProjectSlugs('org-acme', 'u-ama', slug)).toEqual([slug])
    expect(await h.adapter.listWorkspaceSlugs('p-101', slug)).toEqual([])
  })

  it('lists the slugs a new one has to step past, within its own place', async () => {
    expect((await h.adapter.listProjectSlugs('org-acme', 'u-ama', 'project-')).sort()).toEqual([
      'project-101',
      'project-202',
    ])
    expect(await h.adapter.listProjectSlugs('org-globex', 'u-ama', 'project-')).toEqual([])
    expect(await h.adapter.listWorkspaceSlugs('p-101', 'sal')).toEqual(['sales'])
    expect(await h.adapter.listWorkspaceSlugs('p-202', 'sal')).toEqual([])
  })

  it('never names the slug of a project the viewer cannot open', async () => {
    expect(await h.adapter.listProjectSlugs('org-acme', 'u-eve', 'project-')).toEqual([
      'project-101',
    ])
    expect(await h.adapter.listProjectSlugs('org-acme', 'u-fay', 'project-')).toEqual([])
  })

  it('names the people the viewer shares a place with, and everyone to an admin', async () => {
    const people = (viewer: string, options: { seeAll: boolean; notInWholeProject?: string }) =>
      h.adapter.listPeopleOptions('org-acme', viewer, options).then(names)
    expect(await people('u-ama', { seeAll: true })).toEqual([
      'Ama Mensah',
      'Ben Okoro',
      'Dan',
      'Eve',
      'Fay',
      'Gus',
    ])
    expect(await people('u-eve', { seeAll: false })).toEqual([
      'Ama Mensah',
      'Ben Okoro',
      'Dan',
      'Eve',
    ])
    expect(await people('u-fay', { seeAll: false })).toEqual(['Fay'])
    expect(await people('u-ama', { seeAll: true, notInWholeProject: 'p-101' })).toEqual([
      'Eve',
      'Fay',
      'Gus',
    ])
    expect(names(await h.adapter.listOrgAdmins('org-acme', 'u-eve'))).toEqual([
      'Ama Mensah',
      'Ben Okoro',
    ])
    expect(await h.adapter.listOrgAdmins('org-acme', 'u-fay')).toEqual([])
  })

  it('lists a project’s workspaces as each control draws them', async () => {
    expect(await h.adapter.listWorkspaceOptions('p-101', 'u-eve')).toEqual([
      { id: 'ws-sales', name: 'Sales' },
    ])
    expect(await h.adapter.listMenuWorkspaces('p-101', 'u-eve')).toEqual([
      { slug: 'sales', name: 'Sales', colour: expect.any(String), workflows: 3 },
    ])
    expect(await h.adapter.listSwitcherWorkspaces('p-101', 'u-eve')).toEqual([
      {
        slug: 'sales',
        name: 'Sales',
        colour: expect.any(String),
        createdAt: expect.stringMatching(/Z$/),
        workflows: 3,
        functions: 1,
        members: 4,
      },
    ])
  })

  it('draws a workspace card with its first people and how many there are', async () => {
    const [sales] = await h.adapter.listWorkspaceCards('p-101', 'u-ama')
    expect(sales).toEqual({
      id: 'ws-sales',
      slug: 'sales',
      name: 'Sales',
      colour: expect.any(String),
      description: expect.toSatisfy((v) => v === null || typeof v === 'string'),
      createdAt: expect.stringMatching(/Z$/),
      createdByName: 'Ama Mensah',
      counts: {
        workflows: 3,
        functions: 1,
        sharedOut: expect.any(Number),
        failing: expect.any(Number),
        lastRunAt: expect.stringMatching(/Z$/),
      },
      people: {
        count: 4,
        first: [
          { id: 'u-ama', name: 'Ama Mensah', image: null },
          { id: 'u-ben', name: 'Ben Okoro', image: null },
          { id: 'u-dan', name: 'Dan', image: null },
        ],
      },
    })
    expect(names(await h.adapter.listWorkspaceCards('p-101', 'u-gus'))).toEqual(['Ops'])
  })

  it('says how each person stands to the place they would be added to', async () => {
    const inProject = await h.adapter.listProjectCandidates('p-101', 'u-ama', { seeAll: true })
    const standing = inProject.map((row) => [
      row.name,
      row.orgRole,
      row.projectGrant,
      row.workspaces,
    ])
    expect(standing).toEqual([
      ['Ama Mensah', 'owner', null, []],
      ['Ben Okoro', 'admin', null, []],
      ['Dan', 'member', 'member', []],
      ['Eve', 'member', null, ['Sales']],
      ['Fay', 'member', null, []],
      ['Gus', 'member', null, ['Ops']],
    ])
    const inSales = await h.adapter.listWorkspaceCandidates('ws-sales', 'u-ama', { seeAll: true })
    expect(inSales.find((row) => row.id === 'u-eve')).toMatchObject({ workspaceGrant: 'viewer' })
    expect(inSales.find((row) => row.id === 'u-gus')).toMatchObject({
      workspaceGrant: null,
      workspaces: ['Ops'],
    })
  })

  it('keeps a workspace the viewer cannot open out of how someone stands', async () => {
    const rows = await h.adapter.listWorkspaceCandidates('ws-sales', 'u-eve', { seeAll: false })
    expect(names(rows)).toEqual(['Ama Mensah', 'Ben Okoro', 'Dan', 'Eve'])
    const admin = await h.adapter.listProjectCandidates('p-101', 'u-eve', { seeAll: true })
    expect(admin.find((row) => row.id === 'u-gus')!.workspaces).toEqual([])
  })

  it('offers the other organizations the viewer runs to move a project to', async () => {
    expect(await h.adapter.listMoveOrgs('p-101', 'u-ama')).toEqual([])
    await h.db.insert(h.schema.member).values({
      id: 'm-5',
      userId: 'u-ben',
      organizationId: 'org-globex',
      role: 'admin',
      createdAt: RECENT,
    })
    expect(await h.adapter.listMoveOrgs('p-101', 'u-ben')).toEqual([
      { id: 'org-globex', slug: 'globex', name: 'Globex' },
    ])
  })

  it('resolves the project an access editor adds someone to', async () => {
    const add = async (slug?: string) =>
      (await h.adapter.getPersonAccess('org-acme', 'u-eve', slug))?.addToProjectId
    expect(await add('project-202')).toBe('p-202')
    expect(await add('app')).toBeNull()
    expect(await add()).toBeNull()
  })
})
