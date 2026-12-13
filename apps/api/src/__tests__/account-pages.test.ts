import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubCloudflare } from './fixtures/cloudflare.js'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The accounts pages' reads on a real database: what a row carries, and who reads it.

const ACCOUNT = 'a'.repeat(32)
const TOKEN = 'the-secret-token'
const keys = (value: unknown) => Object.keys(value as Record<string, unknown>).sort()
const TOKEN_LINE = ['accountSuffix', 'authKind', 'canDeploy', 'tokenExpiresAt', 'tokenStatus']

describe('the accounts pages', () => {
  let h: SqliteApp
  let prod: string
  let data: string

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
    await h.seed.projectGrant('p-101', 'u-fay', 'admin')
    stubCloudflare(() => ({ status: 'active', accounts: [{ id: ACCOUNT, name: 'Acme' }] }))
    prod = await connect('Production')
    data = await connect('Data', { projectIds: ['p-202'] })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const get = (path: string, user: string) => h.app.request(`/api${path}`, h.as(user))
  const send = (path: string, body: unknown) =>
    h.app.request(`/api${path}`, h.as('u-ben', h.json(body)))
  const read = async (path: string, user: string) => (await get(path, user)).json()

  async function connect(name: string, over: Record<string, unknown> = {}): Promise<string> {
    const res = await send('/connections?org=acme', {
      provider: 'cloudflare',
      name,
      credentials: { accountId: ACCOUNT, apiToken: TOKEN },
      ...over,
    })
    expect(res.status).toBe(201)
    return (await res.json()).id
  }

  it('lists the organization’s cards a page at a time, with no credentials', async () => {
    const first = await read('/org-page/accounts?org=acme&limit=1', 'u-ama')
    const second = await read(
      `/org-page/accounts?org=acme&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`,
      'u-ama',
    )
    expect([...first.data, ...second.data].map((row) => row.id).sort()).toEqual([prod, data].sort())
    expect(second.nextCursor).toBeNull()
    expect(keys(first.data[0])).toEqual(
      [
        ...TOKEN_LINE,
        'allProjects',
        'createdByName',
        'deployments',
        'hiddenProjects',
        'id',
        'name',
        'projects',
      ].sort(),
    )
    expect(JSON.stringify([first, second])).not.toContain(TOKEN)
    expect(JSON.stringify([first, second])).not.toContain(ACCOUNT)
  })

  it('names on a card only the projects the viewer opens', async () => {
    const card = async (user: string) =>
      (await read('/org-page/accounts?org=acme', user)).data.find(
        (row: { id: string }) => row.id === data,
      )
    expect(await card('u-ama')).toMatchObject({
      projects: [{ id: 'p-202', name: 'Project 202' }],
      hiddenProjects: 0,
    })
    expect(await card('u-dan')).toMatchObject({ projects: [], hiddenProjects: 1 })
    expect((await get('/org-page/accounts?org=acme', 'u-hal')).status).toBe(404)
  })

  it('lists a project’s accounts with the totals, and no credentials', async () => {
    expect(await read('/projects/p-101/page/accounts', 'u-dan')).toEqual({
      data: [],
      nextCursor: null,
      totals: { available: 0, owned: 0, gone: 0, addable: 1 },
    })
    await send('/projects/p-101/connections', { connectionIds: [prod] })
    const page = await read('/projects/p-101/page/accounts', 'u-dan')
    expect(page.totals).toEqual({ available: 1, owned: 0, gone: 0, addable: null })
    expect(keys(page.data[0])).toEqual(
      [
        ...TOKEN_LINE,
        'available',
        'createdByName',
        'deployedFrom',
        'deployments',
        'id',
        'isDefault',
        'name',
        'scope',
      ].sort(),
    )
    expect(JSON.stringify(page)).not.toContain(TOKEN)
    expect(JSON.stringify(page)).not.toContain(ACCOUNT)
    expect(await read('/projects/p-101/page/default-account', 'u-dan')).toEqual({
      account: { id: prod, name: 'Production', accountSuffix: 'aaaa' },
    })
    expect(await read('/workspaces/ws-sales/page/account', 'u-eve')).toEqual({
      connectionId: prod,
      connectionName: 'Production',
      source: 'default',
    })
    expect((await get('/workspaces/ws-sales/page/account', 'u-gus')).status).toBe(404)
  })

  it.each([
    'account-options',
    'default-account-options',
    'addable-accounts',
    'accounts/c-x/workspaces',
  ])('answers %s only to those who change the project’s accounts', async (path) => {
    expect((await get(`/projects/p-101/page/${path}`, 'u-fay')).status).toBe(200)
    expect((await get(`/projects/p-101/page/${path}`, 'u-dan')).status).toBe(403)
    expect((await get(`/projects/p-101/page/${path}`, 'u-hal')).status).toBe(404)
  })

  it('offers the dialogs their choices, and nothing more', async () => {
    await send('/projects/p-101/connections', { connectionIds: [prod] })
    expect((await read('/projects/p-101/page/account-options', 'u-fay')).data).toEqual([
      { id: prod, name: 'Production', isDefault: true },
    ])
    expect((await read('/projects/p-101/page/default-account-options', 'u-fay')).data).toEqual([
      { id: prod, name: 'Production', scope: 'shared', attached: true },
    ])
    const addable = (await read('/projects/p-101/page/addable-accounts', 'u-fay')).data
    expect(addable.map((row: { id: string; state: string }) => [row.id, row.state])).toEqual([
      [data, 'restricted'],
      [prod, 'added'],
    ])
    expect(keys(addable[0])).toEqual([
      'accountSuffix',
      'id',
      'name',
      'restrictedTo',
      'state',
      'tokenExpiresAt',
      'tokenStatus',
    ])
    expect(addable[0].restrictedTo).toEqual([])
  })
})
