import { beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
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
  'place',
  'deploy',
  'deploy/accounts',
  'deploy/in-flight',
  'deploy/settings',
  'run-targets',
  'call-targets',
  'bindings',
  'env-vars',
  'nodes/placed',
  'nodes',
  'nodes/templates?types=step',
  'code/changes',
  'code/graph/ver-fn',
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
      accountSuffix: 'a',
      authKind: 'api-token',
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
    await h.db.insert(h.schema.workflowVersions).values({
      id: 'ver-fn',
      workflowId: 'wf-fn',
      version: 3,
      ir: '{"nodes":[{"id":"n","type":"stripe"}],"edges":[]}',
      createdAt: AT,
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
      'dropped',
      'httpOff',
      'id',
      'kind',
      'live',
      'name',
      'noUrl',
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
    await h.db
      .insert(h.schema.projectConnections)
      .values({ projectId: 'p-101', connectionId: 'c-acme', createdAt: AT })
    const overview = await (await read('overview')).json()
    expect(keys(overview)).toEqual([
      'dropped',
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
    ]) {
      const res = await read(bad)
      expect(res.status, bad).toBe(422)
    }
    // A NUL is refused before any route reads it (app.ts).
    for (const bad of ['run-statuses?ids=%00', 'runs?cursor=a%00_2026-10-28T02:00:00.000Z']) {
      expect((await read(bad)).status, bad).toBe(400)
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
    expect((await read('deployments/%00')).status).toBe(400)
  })

  describe('Deploy and the editor’s dialogs', () => {
    beforeEach(async () => {
      await h.db
        .insert(h.schema.projectConnections)
        .values({ projectId: 'p-101', connectionId: 'c-acme', isDefault: true, createdAt: AT })
    })

    it('offers the project’s accounts by the last characters, never the token', async () => {
      const text = await (await read('deploy/accounts')).text()
      expect(text).not.toContain('secret-token')
      expect(JSON.parse(text)).toMatchObject({
        defaultId: 'c-acme',
        connections: [{ id: 'c-acme', name: 'Acme production', accountSuffix: 'a' }],
      })
    })

    it('answers the settings of the account asked for, else the default’s', async () => {
      const settings = await (await read('deploy/settings?account=c-other')).json()
      expect(keys(settings)).toEqual([
        'accountId',
        'config',
        'defaults',
        'live',
        'previewFilename',
        'uiSchema',
      ])
      expect(settings.accountId).toBe('c-acme')
    })

    it('previews the settings card’s file for an account of the project, to whoever can open the item', async () => {
      const preview = (as: string, workflowId = 'wf-fn') =>
        h.app.request(
          `/api/workflows/${workflowId}/page/deploy/preview?projectId=p-101`,
          h.as(as, h.json({ account: 'c-acme', config: { workersDev: true } }, 'POST')),
        )
      const res = await preview('u-ama')
      expect(res.status).toBe(200)
      const text = await res.text()
      expect(text).not.toContain('in-snapshot')
      const body = JSON.parse(text) as { filename: string; content: { workers_dev?: boolean } }
      expect(body.filename).toBe('wrangler.json')
      expect(body.content.workers_dev).toBe(true)
      expect((await preview('u-eve')).status).toBe(200)
      expect((await preview('u-gus')).status).toBe(404)
      expect((await preview('u-cleo')).status).toBe(404)
      await h.db.delete(h.schema.projectConnections)
      expect((await preview('u-ama')).status).toBe(403)
    })

    it('shows what the live deploy went out with as the form’s settings only, never its mappings or steps', async () => {
      await h.db
        .update(h.schema.deployments)
        .set({
          configSnapshot: JSON.stringify({
            workersDev: true,
            bindings: { KV_IN_SNAPSHOT: { kind: 'kv', resourceId: 'ns-in-snapshot' } },
            stepManifest: { steps: ['in-snapshot'] },
          }),
        })
        .where(eq(h.schema.deployments.id, 'd-fn'))
      const text = await (await read('deploy/settings')).text()
      expect(text).not.toContain('in-snapshot')
      const { live } = JSON.parse(text) as { live: Record<string, unknown> }
      expect(live.workersDev).toBe(true)
      expect(live).not.toHaveProperty('bindings')
      expect(live).not.toHaveProperty('stepManifest')
    })

    it('answers nothing to set while no account is chosen', async () => {
      await h.db.update(h.schema.projectConnections).set({ isDefault: false })
      expect(await (await read('deploy/settings')).json()).toBeNull()
    })

    it('says a live function can be called, without its URL', async () => {
      const target = { accountId: 'c-acme', account: 'Acme production', version: 3 }
      expect(await (await read('run-targets')).json()).toEqual([target])
      expect(await (await read('call-targets')).json()).toEqual([{ ...target, callable: true }])
    })

    it('names the account bindings are set on', async () => {
      expect(await (await read('bindings')).json()).toMatchObject({
        account: { id: 'c-acme', name: 'Acme production' },
        consumedQueues: [],
        handlerModules: false,
      })
    })

    it('masks every secret variable', async () => {
      await h.db.update(h.schema.workflows).set({
        envVars: JSON.stringify([
          { name: 'SECRET_KEY', value: 'in-the-clear' },
          { name: 'REGION', value: 'eu' },
        ]),
      })
      const text = await (await read('env-vars')).text()
      expect(text).not.toContain('in-the-clear')
      expect(text).toContain('REGION')
    })

    it('answers the editor the nodes its graph places, then all it may add', async () => {
      const install = (id: string, organizationId = 'org-acme') =>
        h.db.insert(h.schema.installedNodes).values({
          id: `i-${id}`,
          organizationId,
          nodeId: id,
          version: '1.0.0',
          bundle: JSON.stringify({
            definition: { id, name: id },
            templates: { cloudflare: `code of ${id}`, other: null },
          }),
          installedBy: 'u-ama',
          installedAt: AT,
          updatedAt: AT,
        })
      await install('stripe')
      await install('slack')
      await install('theirs', 'org-globex')
      expect(await (await read('nodes/placed')).json()).toEqual({
        types: ['stripe'],
        nodes: [{ id: 'stripe', name: 'stripe' }],
        custom: [],
      })
      const all = (await (await read('nodes')).json()) as { nodes: { id: string }[] }
      expect(all.nodes.map((node) => node.id).sort()).toEqual(['slack', 'stripe'])
      expect(await (await read('nodes/templates?types=stripe,theirs')).json()).toEqual({
        stripe: { cloudflare: 'code of stripe' },
      })
    })

    it('sends a version’s graph hash only while the editor does not have it', async () => {
      const first = (await (await read('code/changes')).json()) as {
        version: { stamp: string; graphHash: string | null }
      }
      expect(first.version.graphHash).toEqual(expect.any(String))
      const again = await read(`code/changes?known=${encodeURIComponent(first.version.stamp)}`)
      expect(await again.json()).toEqual({
        files: [],
        version: { ...first.version, graphHash: null },
      })
    })

    it('answers a graph of its own workflow only', async () => {
      expect((await read('code/graph/ver-fn')).status).toBe(200)
      expect((await read('code/graph/v-elsewhere')).status).toBe(404)
    })

    it('answers the running deploy for the Deploy page, and null with none', async () => {
      expect(await (await read('deploy/in-flight')).json()).toBeNull()
      const startedAt = new Date().toISOString()
      await h.db.insert(h.schema.deployments).values({
        id: 'd-running',
        workflowId: 'wf-fn',
        connectionId: 'c-acme',
        versionNumber: 4,
        serviceName: '',
        status: 'uploading',
        createdBy: 'u-ama',
        startedAt,
        createdAt: AT,
      })
      expect(await (await read('deploy/in-flight')).json()).toEqual({
        deploymentId: 'd-running',
        status: 'uploading',
        version: 4,
        accountName: 'Acme production',
        startedByName: 'Ama Mensah',
        startedAt,
      })
    })

    it.each([
      'deploy?version=%00',
      'nodes/placed?version=%00',
      'code/changes?known=%00',
      'deploy/settings?account=%00',
    ])('refuses %s before the route reads it', async (bad) => {
      expect((await read(bad)).status).toBe(400)
    })
  })
})
