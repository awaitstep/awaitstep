import { beforeEach, describe, expect, it } from 'vitest'
import { createSqliteApp, seedAcme, type SqliteApp } from './sqlite-app.js'

// A workflow's own page, section by section, on a real database: who may read
// it, and that each answers its own keys and nothing more.

const AT = '2026-11-01T00:00:00.000Z'
const keys = (value: unknown) => Object.keys(value as Record<string, unknown>).sort()

const SECTIONS = [
  'head',
  'overview',
  'versions',
  'runs',
  'run-statuses?ids=run_1',
  'deployments',
  'deployments/d-fn',
  'live',
  'removal',
]

describe('an item page', () => {
  let h: SqliteApp

  beforeEach(async () => {
    h = createSqliteApp()
    await seedAcme(h)
    await h.db.insert(h.schema.connections).values({
      id: 'c-acme',
      organizationId: 'org-acme',
      createdBy: 'u-ama',
      provider: 'cloudflare',
      name: 'Acme production',
      credentials: '{"accountId":"a","apiToken":"secret-token"}',
      createdAt: AT,
      updatedAt: AT,
    })
    await h.db.insert(h.schema.workflows).values({
      id: 'wf-fn',
      projectId: 'p-101',
      workspaceId: 'ws-sales',
      createdBy: 'u-ama',
      name: 'Relay',
      kind: 'script',
      createdAt: AT,
      updatedAt: AT,
    })
    await h.db.insert(h.schema.deployments).values({
      id: 'd-fn',
      workflowId: 'wf-fn',
      connectionId: 'c-acme',
      versionNumber: 3,
      serviceName: 'svc',
      serviceUrl: 'https://relay.acme.workers.dev',
      configSnapshot: '{"secret":"in-snapshot"}',
      status: 'success',
      createdAt: AT,
    })
    await h.db.insert(h.schema.workflowRuns).values({
      id: 'run_1',
      workflowId: 'wf-fn',
      connectionId: 'c-acme',
      instanceId: 'instance-1',
      output: '"private-output"',
      status: 'running',
      createdAt: AT,
      updatedAt: AT,
    })
  })

  const read = (section: string, as = 'u-ama', workflowId = 'wf-fn') =>
    h.app.request(
      `/api/workflows/${workflowId}/page/${section}${section.includes('?') ? '&' : '?'}projectId=p-101`,
      h.as(as),
    )

  it.each(SECTIONS)('answers %s to anyone who can open its workspace', async (section) => {
    expect((await read(section)).status).toBe(200)
    // Eve is a Viewer in Sales.
    expect((await read(section, 'u-eve')).status).toBe(200)
  })

  it.each(SECTIONS)(
    'is not found at %s from another workspace or organization',
    async (section) => {
      expect((await read(section, 'u-gus')).status).toBe(404)
      expect((await read(section, 'u-cleo')).status).toBe(404)
      expect((await read(section, 'u-ama', 'wf-none')).status).toBe(404)
    },
  )

  it.each(SECTIONS)('carries no URL, credential, snapshot or output at %s', async (section) => {
    const text = await (await read(section)).text()
    for (const secret of ['workers.dev', 'secret-token', 'in-snapshot', 'private-output']) {
      expect(text).not.toContain(secret)
    }
  })

  it('answers the head, and no more', async () => {
    const head = await (await read('head')).json()
    expect(keys(head)).toEqual([
      'currentVersionId',
      'deployBlocked',
      'deployCount',
      'description',
      'id',
      'kind',
      'live',
      'name',
      'runCount',
      'stamp',
      'workspaceId',
    ])
    expect(head).toMatchObject({
      kind: 'script',
      runCount: 1,
      deployCount: 1,
      live: { version: 3, versionId: null, locked: false },
    })
  })

  it('says whether a function can be called, judged here', async () => {
    const overview = await (await read('overview')).json()
    expect(keys(overview)).toEqual([
      'headStamp',
      'latest',
      'libraryUpdates',
      'live',
      'notCallable',
      'ranEver',
      'recent',
      'runs24h',
      'took',
    ])
    expect(overview.notCallable).toBe(false)
    await h.db.update(h.schema.deployments).set({ serviceUrl: null })
    expect((await (await read('overview')).json()).notCallable).toBe(true)
    // A workflow is triggered, not called.
    expect((await (await read('overview', 'u-ama', 'wf-sales')).json()).notCallable).toBe(false)
  })

  it('answers only the named runs’ statuses, of this workflow', async () => {
    expect(await (await read('run-statuses?ids=run_1,run_none,run_1')).json()).toEqual([
      { id: 'run_1', status: 'running' },
    ])
    expect(await (await read('run-statuses?ids=run_1', 'u-ama', 'wf-sales')).json()).toEqual([])
  })

  it('refuses no ids, too many, and a made-up cursor', async () => {
    const many = Array.from({ length: 101 }, (_, i) => `r${i}`).join(',')
    for (const bad of [
      'run-statuses',
      'run-statuses?ids=,',
      `run-statuses?ids=${many}`,
      'runs?cursor=nope',
      'versions?cursor=nope',
      'deployments?cursor=nope',
      'runs?result=other',
      'run-statuses?ids=%00',
      'runs?cursor=a%00_2026-10-28T02:00:00.000Z',
    ]) {
      const res = await read(bad)
      expect(res.status, bad).toBe(422)
    }
  })

  it('keeps a deployment’s details to its own workflow', async () => {
    expect(await (await read('deployments/d-fn')).json()).toEqual({
      serviceName: 'svc',
      error: null,
      startedAt: null,
      cancelledByName: null,
    })
    expect((await read('deployments/d-fn', 'u-ama', 'wf-sales')).status).toBe(404)
    expect((await read('deployments/%00')).status).toBe(404)
  })
})
