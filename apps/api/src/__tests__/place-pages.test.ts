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
]
const WORKSPACE: [string, string[]][] = [
  ['general', ['description', 'functions', 'workflows']],
  ['welcome', ['projectAdmins', 'projectKeys', 'shared', 'variables']],
  ['members', ['hasOtherWorkspaces', 'people']],
  ['move', ['onlyWorkspace', 'targets']],
  ['move/items', ['data', 'nextCursor', 'total']],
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

  it.each(['kind=other', 'kind=workflow&filter=broken', 'kind=workflow&cursor=nope'])(
    'refuses a list of %s',
    async (query) => {
      const res = await h.app.request(`/api/workspaces/ws-sales/page/items?${query}`, h.as('u-ama'))
      expect(res.status).toBe(422)
    },
  )
})
