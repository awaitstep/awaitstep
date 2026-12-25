import { beforeEach, describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// A project's and a workspace's own pages, section by section, on a real
// database: who may read each, and that it answers its own keys and nothing more.

const keys = (value: unknown) => Object.keys(value as Record<string, unknown>).sort()

const PROJECT: [string, string[]][] = [
  ['general', ['description', 'updatedAt', 'workflows', 'workspaces']],
  ['general/removal', ['workspaces']],
  [
    'welcome',
    ['cloudflareConnected', 'createdAt', 'hasTeammates', 'orgVariables', 'projectVariables'],
  ],
  ['new-workspace', ['admins', 'projectKeys', 'variables']],
  ['members/whole', ['data', 'nextCursor']],
  ['members/workspaces', ['data', 'nextCursor']],
  ['keys/own', ['counts', 'data', 'nextCursor']],
  ['keys/reaching', ['counts', 'data', 'nextCursor']],
  ['keys/workspaces', ['data']],
  ['accounts', ['data', 'nextCursor', 'totals']],
  ['workspace-accounts', ['data', 'nextCursor']],
  ['account-options', ['data']],
  ['default-account-options', ['data']],
  ['addable-accounts', ['data']],
  ['accounts/c-none/removal', ['live', 'workspaces']],
  ['default-account', ['account']],
]
const WORKSPACE: [string, string[]][] = [
  ['general', ['description', 'functions', 'workflows']],
  ['welcome', ['projectAdmins', 'projectKeys', 'shared', 'variables']],
  ['members/own', ['data', 'nextCursor']],
  ['members/inherited', ['data', 'nextCursor']],
  ['members/leaving', ['opensAnother']],
  ['account', ['connectionId', 'connectionName', 'source']],
  ['move', ['onlyWorkspace', 'targets']],
  ['move/items', ['data', 'nextCursor', 'total']],
  ['shared', ['data', 'nextCursor']],
  ['keys/own', ['counts', 'data', 'nextCursor']],
  ['keys/shared', ['counts', 'data', 'nextCursor']],
  ['keys/project', ['counts', 'data', 'nextCursor']],
  ['items?kind=workflow', ['counts', 'data', 'empty', 'nextCursor']],
]
const SECTIONS = [
  ...PROJECT.map(([path, answer]) => [`/api/projects/p-101/page/${path}`, answer] as const),
  ...WORKSPACE.map(([path, answer]) => [`/api/workspaces/ws-sales/page/${path}`, answer] as const),
]

describe('a project’s and a workspace’s pages', () => {
  let h: SqliteApp

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
  })

  it.each(SECTIONS)('answers %s with its own keys', async (path, answer) => {
    const res = await h.app.request(path, h.as('u-ama'))
    expect(res.status).toBe(200)
    expect(keys(await res.json())).toEqual(answer)
  })

  it.each(SECTIONS)('hides %s from someone who cannot open the place', async (path) => {
    expect((await h.app.request(path, h.as('u-hal'))).status).toBe(404)
    expect((await h.app.request(path, h.as('u-fay'))).status).toBe(404)
  })

  it('cuts a project to the workspaces the viewer opens', async () => {
    const general = await h.app.request('/api/projects/p-101/page/general', h.as('u-gus'))
    expect(await general.json()).toMatchObject({ workspaces: 1 })
    const removal = await h.app.request('/api/projects/p-101/page/general/removal', h.as('u-gus'))
    expect(await removal.json()).toEqual({ workspaces: ['Ops'] })
  })

  it('answers list rows with the fields a row draws', async () => {
    const res = await h.app.request(
      '/api/workspaces/ws-sales/page/items?kind=workflow',
      h.as('u-ama'),
    )
    const { data } = await res.json()
    expect(keys(data[0])).toEqual([
      'deployed',
      'description',
      'id',
      'lastRunAt',
      'name',
      'recentRuns',
      'shared',
      'version',
    ])
  })

  it('answers what other workspaces shared a page at a time, with the fields a card draws', async () => {
    await h.seed.workflow('wf-a', 'p-101', 'ws-sales', 'A')
    await h.seed.workflow('wf-b', 'p-101', 'ws-sales', 'B')
    await h.seed.workflow('wf-own', 'p-101', 'ws-ops', 'Own')
    for (const id of ['wf-a', 'wf-b', 'wf-own']) {
      await h.app.request(
        `/api/workflows/${id}/share?projectId=p-101`,
        h.as('u-ama', h.json({ shared: true }, 'PUT')),
      )
    }
    const read = async (query: string) =>
      (await h.app.request(`/api/workspaces/ws-ops/page/shared?${query}`, h.as('u-gus'))).json()
    const first = await read('limit=1')
    expect(keys(first.data[0])).toEqual(['canOpen', 'from', 'id', 'kind', 'name', 'version'])
    expect(keys(first.data[0].from)).toEqual(['colour', 'name', 'slug'])
    expect(first.data[0]).toMatchObject({ canOpen: false, from: { slug: 'sales' } })
    const rest = await read(`limit=1&cursor=${encodeURIComponent(first.nextCursor)}`)
    expect([first.data[0].id, rest.data[0].id].sort()).toEqual(['wf-a', 'wf-b'])
    expect(rest.nextCursor).toBeNull()
  })

  it.each(['kind=other', 'kind=workflow&filter=broken', 'kind=workflow&cursor=nope'])(
    'refuses a list of %s',
    async (query) => {
      const res = await h.app.request(`/api/workspaces/ws-sales/page/items?${query}`, h.as('u-ama'))
      expect(res.status).toBe(422)
    },
  )
})
