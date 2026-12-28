import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { inArray } from 'drizzle-orm'
import type { ConnectionWrite } from '../types.js'
import {
  type Harness,
  T0,
  d1Harness,
  pgHarness,
  seed,
  sqliteHarness,
} from './fixtures/workspaces-db.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 })

const CREDS = JSON.stringify({ accountId: 'a'.repeat(32), apiToken: 'tok' })
// What a route works out of them and stores beside them.
const FACTS = { accountSuffix: 'aaaa', authKind: 'api-token', canDeploy: true } as const

// Acme's accounts: Prod and Archive serve every project, Sandbox Project 101,
// Data Project 202 only. Dan opens Sales alone.
describe.each([
  ['sqlite', sqliteHarness],
  ['pg', pgHarness],
  ['d1', d1Harness],
])('a project’s account reads on %s', (_name, makeHarness) => {
  let h: Harness & { dispose?: () => Promise<void> }

  const orgAccount = (id: string, name: string, over: Partial<ConnectionWrite> = {}) =>
    h.adapter.createConnection({
      id,
      organizationId: 'org-acme',
      createdBy: 'u-ben',
      provider: 'cloudflare',
      name,
      credentials: CREDS,
      facts: FACTS,
      ...over,
    })
  const ownAccount = (id: string, name: string) =>
    h.adapter.createProjectConnection({
      id,
      projectId: 'p-101',
      organizationId: 'org-acme',
      createdBy: 'u-dan',
      provider: 'cloudflare',
      name,
      credentials: CREDS,
      facts: FACTS,
      makeDefault: false,
    })
  const add = (connectionIds: string[]) =>
    h.adapter.addProjectConnections({
      projectId: 'p-101',
      organizationId: 'org-acme',
      connectionIds,
      createdBy: 'u-ama',
    })
  const setWorkspace = (workspaceId: string, connectionId: string) =>
    h.adapter.setWorkspaceConnection({
      projectId: 'p-101',
      workspaceId,
      connectionId,
      setBy: 'u-ama',
    })

  beforeEach(async () => {
    h = await makeHarness()
    await seed(h)
    const s = h.schema
    await h.db.insert(s.user).values({
      id: 'u-dan',
      name: 'Dan Ito',
      email: 'dan@acme.test',
      emailVerified: true,
      createdAt: T0,
      updatedAt: T0,
    })
    await h.db.insert(s.member).values({
      id: 'm-dan',
      userId: 'u-dan',
      organizationId: 'org-acme',
      role: 'member',
      createdAt: T0,
    })
    await h.db
      .insert(s.workspaceMembers)
      .values({ workspaceId: 'ws-sales', userId: 'u-dan', role: 'admin', createdAt: T0 })
    await orgAccount('c-prod', 'Prod')
    await orgAccount('c-archive', 'Archive')
    await orgAccount('c-sandbox', 'Sandbox', { allProjects: false, projectIds: ['p-101'] })
    await orgAccount('c-data', 'Data', { allProjects: false, projectIds: ['p-202'] })
  })

  afterEach(async () => {
    await h.dispose?.()
  })

  it('counts what the project could add while it has no account', async () => {
    expect(await h.adapter.pageProjectAccounts('p-101', 'u-ama')).toEqual({
      data: [],
      nextCursor: null,
      totals: { available: 0, owned: 0, gone: 0, addable: 3 },
    })
    expect(await h.adapter.pageWorkspaceAccounts('p-101', 'u-ama')).toEqual({
      data: [],
      nextCursor: null,
    })
  })

  it('lists its accounts a page at a time, the default first, with the totals once', async () => {
    await add(['c-prod', 'c-archive', 'c-sandbox'])
    await ownAccount('c-own', 'Prod')
    await h.adapter.updateConnection('c-sandbox', {
      organizationId: 'org-acme',
      projectIds: ['p-202'],
    })
    await h.adapter.setProjectDefaultConnection('p-101', 'c-prod')
    const all = await h.adapter.pageProjectAccounts('p-101', 'u-ama')
    expect(all.data.map((row) => [row.id, row.isDefault, row.available])).toEqual([
      ['c-prod', true, true],
      ['c-archive', false, true],
      ['c-own', false, true],
      ['c-sandbox', false, false],
    ])
    expect(all.totals).toEqual({ available: 2, owned: 1, gone: 1, addable: null })
    const walked: string[][] = []
    let cursor: string | undefined
    do {
      const page = await h.adapter.pageProjectAccounts('p-101', 'u-ama', { limit: 1, cursor })
      expect(page.totals === null).toBe(cursor !== undefined)
      walked.push(page.data.map((row) => row.id))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(walked).toEqual([['c-prod'], ['c-archive'], ['c-own'], ['c-sandbox']])
  })

  it('counts deployments only from the workspaces the reader opens', async () => {
    await add(['c-prod'])
    await h.db
      .update(h.schema.deployments)
      .set({ connectionId: 'c-prod' })
      .where(inArray(h.schema.deployments.id, ['d-1', 'd-2', 'd-3']))
    const [row] = (await h.adapter.pageProjectAccounts('p-101', 'u-ama')).data
    expect(row).toEqual({
      id: 'c-prod',
      provider: 'cloudflare',
      name: 'Prod',
      ...FACTS,
      createdByName: 'Ben Okoro',
      scope: 'shared',
      tokenStatus: expect.any(String),
      tokenExpiresAt: null,
      isDefault: true,
      available: true,
      deployments: { count: 2, lastAt: '2026-10-22T00:00:00.000Z' },
      deployedFrom: ['Sales'],
    })
    const [unseen] = (await h.adapter.pageProjectAccounts('p-101', 'u-cleo')).data
    expect(unseen).toMatchObject({ deployments: { count: 0, lastAt: null }, deployedFrom: [] })
  })

  it('says where each workspace the reader opens deploys', async () => {
    await add(['c-prod'])
    await add(['c-archive'])
    await setWorkspace('ws-ops', 'c-archive')
    const first = await h.adapter.pageWorkspaceAccounts('p-101', 'u-ama', { limit: 1 })
    expect(first.data).toEqual([
      {
        workspaceId: 'ws-ops',
        name: 'Ops',
        connectionId: 'c-archive',
        connectionName: 'Archive',
        source: 'override',
        lastDeployAt: null,
      },
    ])
    const second = await h.adapter.pageWorkspaceAccounts('p-101', 'u-ama', {
      limit: 1,
      cursor: first.nextCursor,
    })
    expect(second.data.map((row) => [row.workspaceId, row.source, row.connectionName])).toEqual([
      ['ws-sales', 'default', 'Prod'],
    ])
    expect(second.nextCursor).toBeNull()
    const dans = await h.adapter.pageWorkspaceAccounts('p-101', 'u-dan')
    expect(dans.data.map((row) => row.workspaceId)).toEqual(['ws-sales'])
  })

  it('offers a workspace only the accounts the project can deploy with', async () => {
    await add(['c-prod', 'c-archive', 'c-sandbox'])
    await h.adapter.updateConnection('c-sandbox', {
      organizationId: 'org-acme',
      projectIds: ['p-202'],
    })
    expect(await h.adapter.listAccountOptions('p-101')).toEqual([
      { id: 'c-archive', name: 'Archive', isDefault: true },
      { id: 'c-prod', name: 'Prod', isDefault: false },
    ])
    expect(await h.adapter.listAccountOptions('p-202')).toEqual([])
  })

  it('offers as default its accounts, then the organization’s it could add', async () => {
    await add(['c-prod'])
    await ownAccount('c-own', 'Checkout')
    expect(await h.adapter.listDefaultAccountOptions('p-101')).toEqual([
      { id: 'c-prod', name: 'Prod', scope: 'shared', attached: true },
      { id: 'c-own', name: 'Checkout', scope: 'project', attached: true },
      { id: 'c-archive', name: 'Archive', scope: 'shared', attached: false },
      { id: 'c-sandbox', name: 'Sandbox', scope: 'shared', attached: false },
    ])
    // Never another project's own account.
    const other = await h.adapter.listDefaultAccountOptions('p-202')
    expect(other.map((row) => row.id)).toEqual(['c-archive', 'c-data', 'c-prod'])
  })

  it('names the workspaces set to an account, to those who open them', async () => {
    await add(['c-prod', 'c-archive'])
    await setWorkspace('ws-ops', 'c-archive')
    await setWorkspace('ws-sales', 'c-archive')
    const named = (viewer: string, id = 'c-archive') =>
      h.adapter.getAccountRemoval('p-101', id, viewer).then((removal) => removal.workspaces)
    expect(await named('u-ama')).toEqual(['Ops', 'Sales'])
    expect(await named('u-dan')).toEqual(['Sales'])
    expect(await named('u-ama', 'c-prod')).toEqual([])
  })
})
