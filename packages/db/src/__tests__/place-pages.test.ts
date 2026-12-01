import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import {
  type Harness,
  d1Harness,
  NOW,
  pgHarness,
  seed,
  seedDeployAccount,
  sqliteHarness,
  T0,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

// What a project's and a workspace's own pages read.

const AT = NOW.toISOString()

describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('a place’s page reads on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    await seedDeployAccount(h)
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  const items = (
    filter: 'all' | 'deployed' | 'draft' | 'failing' = 'all',
    page?: { cursor?: string | null; limit?: number },
  ) => h.adapter.listWorkspaceItems('ws-sales', 'workflow', filter, page)
  const names = (page: Awaited<ReturnType<typeof items>>) => page!.data.map((item) => item.name)

  it('lists a workspace’s workflows with what each row draws', async () => {
    const page = await items()
    expect(names(page)).toEqual(['Draft', 'CRM sync', 'Lead enrichment'])
    expect(page).toMatchObject({
      nextCursor: null,
      counts: { all: 3, deployed: 1, draft: 2, failing: 1 },
      empty: false,
    })
    expect(page!.data[2]).toEqual({
      id: 'wf-enrich',
      name: 'Lead enrichment',
      description: null,
      deployed: true,
      version: 2,
      shared: false,
      recentRuns: ['complete', 'errored', 'complete'],
      lastRunAt: '2026-10-28T02:00:00.000Z',
    })
    expect(page!.data[0]).toMatchObject({
      deployed: false,
      version: null,
      recentRuns: [],
      lastRunAt: null,
    })
  })

  it.each([
    ['deployed', ['Lead enrichment']],
    ['draft', ['Draft', 'CRM sync']],
    ['failing', ['CRM sync']],
  ] as const)('filters to %s, with the counts of every filter', async (filter, expected) => {
    const page = await items(filter)
    expect(names(page)).toEqual(expected)
    expect(page!.counts).toEqual({ all: 3, deployed: 1, draft: 2, failing: 1 })
  })

  it('keeps an item failing while a run after its failed one is still going', async () => {
    const at = '2026-10-28T09:00:00.000Z'
    await h.db.insert(h.schema.workflowRuns).values({
      id: 'r-next',
      workflowId: 'wf-sync',
      versionId: null,
      connectionId: null,
      instanceId: 'r-next',
      status: 'running',
      createdAt: at,
      updatedAt: at,
    })
    const page = await items('failing')
    expect(page!.data).toMatchObject([{ id: 'wf-sync', lastRunAt: at }])
    expect(page!.counts!.failing).toBe(1)
  })

  it('pages newest first, counting on the first page alone', async () => {
    const first = await items('all', { limit: 2 })
    expect(names(first)).toEqual(['Draft', 'CRM sync'])
    const next = await items('all', { limit: 2, cursor: first!.nextCursor })
    expect(names(next)).toEqual(['Lead enrichment'])
    expect(next).toMatchObject({ nextCursor: null, counts: null, empty: false })
  })

  it('tells an empty list from an empty workspace', async () => {
    await h.db.delete(h.schema.workflows).where(eq(h.schema.workflows.kind, 'workflow'))
    expect(await items()).toEqual({
      data: [],
      nextCursor: null,
      counts: { all: 0, deployed: 0, draft: 0, failing: 0 },
      empty: false,
    })
    expect(await h.adapter.listWorkspaceItems('ws-ops', 'script', 'all')).toMatchObject({
      data: [],
      empty: true,
    })
    expect(await h.adapter.listWorkspaceItems('ws-none', 'script', 'all')).toBeNull()
  })

  it('counts a project’s and a workspace’s own contents for their General pages', async () => {
    expect(await h.adapter.getProjectGeneral('p-101', 'u-ama')).toEqual({
      description: null,
      updatedAt: T0,
      workspaces: 2,
      workflows: 3,
    })
    expect(await h.adapter.listProjectRemoval('p-101', 'u-ama')).toEqual(['Sales', 'Ops'])
    expect(await h.adapter.getWorkspaceGeneral('ws-sales')).toEqual({
      description: null,
      workflows: 3,
      functions: 1,
    })
    expect(await h.adapter.getProjectGeneral('p-none', 'u-ama')).toBeNull()
    expect(await h.adapter.getWorkspaceGeneral('ws-none')).toBeNull()
  })

  it('says what a new project has set up, and whether anyone else is in it', async () => {
    expect(await h.adapter.getProjectWelcome('p-101', 'u-ama', AT)).toEqual({
      createdAt: T0,
      cloudflareConnected: false,
      orgVariables: 0,
      projectVariables: 0,
      hasTeammates: true,
    })
    await h.db.delete(h.schema.member).where(eq(h.schema.member.userId, 'u-ben'))
    expect(await h.adapter.getProjectWelcome('p-101', 'u-ama', AT)).toMatchObject({
      hasTeammates: false,
    })
  })

  it('says what a workspace starts with: the project’s admins and what others share', async () => {
    await h.adapter.setWorkflowShared('wf-enrich', 'ws-sales', 'u-ama', true)
    expect(await h.adapter.getWorkspaceWelcome('ws-ops', AT)).toEqual({
      projectAdmins: {
        count: 2,
        first: [
          { id: 'u-ama', name: 'Ama Mensah', image: null },
          { id: 'u-ben', name: 'Ben Okoro', image: null },
        ],
      },
      projectKeys: 0,
      variables: 0,
      shared: {
        count: 1,
        first: [
          { id: 'wf-enrich', name: 'Lead enrichment', from: { name: 'Sales', colour: 'blue' } },
        ],
      },
    })
    // Its own shares, and another project's, are not shared with it.
    expect(await h.adapter.getWorkspaceWelcome('ws-sales', AT)).toMatchObject({
      shared: { count: 0, first: [] },
    })
    expect(await h.adapter.getWorkspaceWelcome('ws-202', AT)).toMatchObject({
      shared: { count: 0, first: [] },
    })
    expect(await h.adapter.getNewWorkspace('p-101', AT)).toEqual({
      admins: 2,
      projectKeys: 0,
      variables: 0,
    })
  })

  it('draws a workspace’s Overview with its people and what it is', async () => {
    const sales = await h.adapter.workspacePageOverview('ws-sales', NOW)
    expect(sales).toMatchObject({ description: null, firstInProject: true })
    expect(sales!.people).toEqual([
      {
        id: 'u-ama',
        name: 'Ama Mensah',
        email: 'ama@acme.test',
        image: null,
        orgRole: 'owner',
        projectGrant: null,
        workspaceGrant: null,
      },
      expect.objectContaining({ id: 'u-ben' }),
    ])
    expect(await h.adapter.workspacePageOverview('ws-ops', NOW)).toMatchObject({
      firstInProject: false,
    })
  })
  it('offers the project’s other workspaces the viewer may edit to move into', async () => {
    expect(await h.adapter.getMoveTargets('ws-sales', 'u-ama')).toEqual({
      targets: [{ id: 'ws-ops', slug: 'ops', name: 'Ops' }],
      onlyWorkspace: false,
    })
    expect(await h.adapter.getMoveTargets('ws-202', 'u-ama')).toEqual({
      targets: [],
      onlyWorkspace: true,
    })
    // A member with no grant in the project opens neither.
    expect(await h.adapter.getMoveTargets('ws-sales', 'u-cleo')).toEqual({
      targets: [],
      onlyWorkspace: true,
    })
  })

  it('pages what can be moved, counting it once', async () => {
    const first = await h.adapter.listMoveItems('ws-sales', { limit: 3 })
    expect(first).toMatchObject({ total: 4, data: [{ name: 'Draft' }, {}, {}] })
    expect(first!.data[0]).toEqual({
      id: 'wf-draft',
      name: 'Draft',
      kind: 'workflow',
      deployed: false,
      version: null,
      shared: false,
    })
    const rest = await h.adapter.listMoveItems('ws-sales', { limit: 3, cursor: first!.nextCursor! })
    expect(rest).toMatchObject({ total: null, nextCursor: null })
    expect([...first!.data, ...rest!.data].map((item) => item.kind).sort()).toEqual([
      'script',
      'workflow',
      'workflow',
      'workflow',
    ])
  })

  it('lists a workspace’s members and says whether the viewer has another one', async () => {
    const page = await h.adapter.getWorkspaceMembersPage('ws-sales', 'u-ama')
    expect(page!.people.map((person) => person.id)).toEqual(['u-ama', 'u-ben'])
    expect(page!.hasOtherWorkspaces).toBe(true)
    expect(await h.adapter.getWorkspaceMembersPage('ws-202', 'u-ama')).toMatchObject({
      hasOtherWorkspaces: false,
    })
  })
})
