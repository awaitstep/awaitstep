import { beforeEach, describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// The access keys pages' tables on a real database: who reads each, and what a row carries.

const ROW = [
  'createdByName',
  'expiresAt',
  'id',
  'keyPrefix',
  'keySuffix',
  'lastUsedAt',
  'level',
  'mine',
  'name',
  'permissions',
  'reaches',
  'source',
]
const keys = (value: unknown) => Object.keys(value as Record<string, unknown>).sort()

describe('the access keys pages', () => {
  let h: SqliteApp

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
    await h.seed.key('k-org', 'u-ama', { level: 'organization' }, { projects: ['read'] })
    await h.seed.key('k-prj', 'u-ama', { level: 'project', projectId: 'p-101' }, { runs: ['read'] })
    await h.seed.key(
      'k-ws',
      'u-ama',
      { level: 'workspace', projectId: 'p-101', workspaceId: 'ws-ops' },
      { runs: ['read'] },
    )
  })

  const get = (path: string, user: string) => h.app.request(`/api${path}`, h.as(user))

  it('gives the organization’s keys to owners and admins only', async () => {
    const res = await get('/org-page/keys?org=acme', 'u-ama')
    const body = await res.json()
    expect(body.counts).toEqual({ total: 1, active: 1 })
    expect(keys(body.data[0])).toEqual(ROW)
    expect(body.data[0]).toMatchObject({ id: 'k-org', permissions: { projects: ['read'] } })
    expect((await get('/org-page/keys?org=acme', 'u-dan')).status).toBe(403)
    expect((await get('/org-page/keys?org=acme', 'u-hal')).status).toBe(404)
  })

  it('lists a project’s keys to its members, the secret’s end only to who manages them', async () => {
    const own = async (user: string) => (await get('/projects/p-101/page/keys/own', user)).json()
    expect((await own('u-ama')).data[0]).toMatchObject({
      id: 'k-prj',
      keySuffix: '-prj',
      reaches: { count: 1, first: ['Project 101'] },
    })
    expect(keys((await own('u-dan')).data[0])).toEqual(ROW.filter((key) => key !== 'keySuffix'))
    for (const table of ['own', 'reaching', 'workspaces']) {
      expect((await get(`/projects/p-101/page/keys/${table}`, 'u-gus')).status).toBe(403)
    }
  })

  it('counts each workspace’s keys', async () => {
    const res = await get('/projects/p-101/page/keys/workspaces', 'u-dan')
    expect(await res.json()).toEqual({
      data: [{ workspace: { id: 'ws-ops', slug: 'ops', name: 'Ops', colour: 'green' }, count: 1 }],
    })
  })

  it('lists a workspace’s keys to its editors, not to viewers', async () => {
    const ids = async (table: string) => {
      const res = await get(`/workspaces/ws-ops/page/keys/${table}`, 'u-gus')
      return (await res.json()).data.map((row: { id: string }) => row.id)
    }
    expect(await ids('own')).toEqual(['k-ws'])
    expect(await ids('shared')).toEqual([])
    expect(await ids('project')).toEqual(['k-prj'])
    for (const table of ['own', 'shared', 'project']) {
      expect((await get(`/workspaces/ws-sales/page/keys/${table}`, 'u-eve')).status).toBe(403)
    }
  })

  it('answers no access key', async () => {
    const init = await h.seed.key(
      'k-all',
      'u-ama',
      { level: 'project', projectId: 'p-101' },
      { workspaces: ['read'], runs: ['read'] },
    )
    for (const path of [
      '/org-page/keys?org=acme',
      '/projects/p-101/page/keys/own',
      '/workspaces/ws-ops/page/keys/own',
    ]) {
      expect([401, 403]).toContain((await h.app.request(`/api${path}`, init)).status)
    }
  })
})
