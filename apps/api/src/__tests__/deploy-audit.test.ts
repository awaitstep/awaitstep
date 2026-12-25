import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { DeployRunOptions } from '@awaitstep/codegen'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import { TAKEDOWN_FAILED, UNREADABLE_CREDENTIALS } from '../routes/deploy.js'
import {
  createTestApp,
  mockDb,
  patchStoredVersion,
  recordedAuditEvents,
  resetStore,
  sentNotifications,
  setTestOrgRole,
  storedDeployments,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

// Deploys and takedowns in the audit log (B7). The provider is real except
// for the calls that would reach Cloudflare: credentials, deploy, destroy.

const outcome = {
  success: true,
  throws: false,
  uploads: false,
  /** `throws`: the provider call itself fails, e.g. the network. */
  destroys: true as boolean | 'throws',
  detached: [] as string[],
}
/** The Workers a destroy was asked to delete. */
let destroyed: string[] = []
/** Run while the account's credentials are checked: the last thing a deploy waits on before its record. */
let whileChecking: (() => void) | null = null
/** Resolves when a test lets the provider's deploy finish (otherwise it finishes at once). */
let deployGate: Promise<void> | null = null

const deployed = () =>
  outcome.throws
    ? Promise.reject(new Error('wrangler failed in /srv/build/acct-123/worker.js'))
    : Promise.resolve({
        success: outcome.success,
        deploymentId: 'awaitstep-wf-1',
        ...(outcome.success ? {} : { error: 'boom' }),
        ...(outcome.success && outcome.detached.length > 0 && { detachedQueues: outcome.detached }),
      })

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'verifyCredentials') {
            return () => {
              whileChecking?.()
              return Promise.resolve({ valid: true })
            }
          }
          if (property === 'deploy' && deployGate) {
            const gate = deployGate
            // Like the Cloudflare adapter's `report`: progress is sent without waiting on it.
            return async (_b: unknown, _c: unknown, run?: DeployRunOptions) => {
              run?.onProgress?.({ stage: 'INITIALIZING', message: 'Starting', progress: 0 })
              await gate
              run?.onProgress?.({ stage: 'DEPLOYING', message: 'Uploading', progress: 60 })
              run?.onProgress?.({ stage: 'COMPLETED', message: 'Done', progress: 100 })
              return { success: true, deploymentId: 'awaitstep-wf-1' }
            }
          }
          if (property === 'destroy') {
            return (name: string) => {
              destroyed.push(name)
              if (outcome.destroys === 'throws') {
                return Promise.reject(new Error('connect failed in /srv/build/acct-123'))
              }
              return Promise.resolve(
                outcome.destroys ? { success: true } : { success: false, error: 'Forbidden' },
              )
            }
          }
          if (property === 'deploy') {
            return async (_b: unknown, _c: unknown, run?: DeployRunOptions) => {
              if (outcome.uploads) await run?.beforeUpload?.()
              return deployed()
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const validIR = {
  metadata: {
    name: 'test',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  nodes: [
    {
      id: 'step-1',
      type: 'step',
      name: 'Hello',
      position: { x: 0, y: 0 },
      version: '1.0.0',
      provider: 'cloudflare',
      data: { code: 'return 1;' },
    },
  ],
  edges: [],
  entryNodeId: 'step-1',
}

const url = (path: string) => `/api/workflows/wf-1${path}?projectId=${TEST_PROJECT_ID}`
const post = (app: ReturnType<typeof createTestApp>, path: string, body: unknown) =>
  app.request(url(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

describe('deploys in the audit log', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    outcome.success = true
    outcome.throws = false
    outcome.uploads = false
    outcome.destroys = true
    outcome.detached = []
    destroyed = []
    deployGate = null
    whileChecking = null
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    const version = await mockDb.createVersion({
      id: 'v-1',
      workflowId: 'wf-1',
      ir: JSON.stringify(validIR),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    await mockDb.createConnection({
      id: 'conn-1',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Production',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
    })
  })

  // sc-738: the version a deployment names holds what went out.
  it.each(['/deploy', '/deploy-stream'])(
    'starts nothing on %s when the version was saved over while the deploy was being built',
    async (path) => {
      whileChecking = () =>
        patchStoredVersion('v-1', { ir: JSON.stringify({ ...validIR, entryNodeId: 'step-1 ' }) })
      const res = await post(app, path, { connectionId: 'conn-1' })
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({
        error: 'This workflow changed while the deploy was starting. Deploy again.',
      })
      expect(storedDeployments('wf-1')).toEqual([])
      expect(recordedAuditEvents()).toEqual([])
    },
  )

  it('starts nothing when the version was locked while the deploy was being built', async () => {
    whileChecking = () => patchStoredVersion('v-1', { locked: 1 })
    const res = await post(app, '/deploy', { connectionId: 'conn-1' })
    expect(res.status).toBe(409)
    expect(storedDeployments('wf-1')).toEqual([])
  })

  it.each([
    ['may only deploy', ['read', 'deploy'], false],
    ['may also write', ['read', 'write', 'deploy'], true],
  ])('a key that %s saves file changes into the version on deploy: %s', async (_, cells, saves) => {
    const KEY = 'ask_deploy_files_key_0123456789abcdef'
    await mockDb.createApiKey({
      id: 'key-files',
      level: 'project',
      organizationId: TEST_ORG_ID,
      projectIds: [TEST_PROJECT_ID],
      createdBy: TEST_USER_ID,
      name: 'key',
      keyHash: await hashApiKey(KEY),
      keyPrefix: KEY.slice(0, 8),
      scopes: '[]',
      permissions: JSON.stringify({ workflows: cells }),
      expiresAt: null,
    })
    const source = 'export const note = 1\n'
    await mockDb.upsertWorkflowFile({
      id: 'f-note',
      workflowId: 'wf-1',
      path: 'lib/note.ts',
      source,
      hash: 'h-note',
      size: source.length,
    })
    const res = await app.request('/api/workflows/wf-1/deploy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ connectionId: 'conn-1' }),
    })
    expect(res.status).toBe(200)
    const held = (await mockDb.getWorkflowVersion('wf-1', 'v-1'))!.ir.includes('lib/note.ts')
    expect(held).toBe(saves)
  })

  it('records a deploy with its version and connection, both ways of deploying', async () => {
    expect((await post(app, '/deploy', { connectionId: 'conn-1' })).status).toBe(200)
    const stream = await post(app, '/deploy-stream', { connectionId: 'conn-1' })
    await stream.text()
    expect(recordedAuditEvents().map((e) => [e.event, e.kind, e.target, e.detail])).toEqual([
      ['workflow.deploy', 'deploy', 'Lead enrichment v1', 'Production · Dashboard'],
      ['workflow.deploy', 'deploy', 'Lead enrichment v1', 'Production · Dashboard'],
    ])
    expect(JSON.stringify(recordedAuditEvents())).not.toContain('token')
  })

  // A consumer was removed from the customer's account: the deploy's warning is shown once and kept nowhere.
  it('keeps the queues a deploy detached its worker from, and leaves them out of the answer', async () => {
    outcome.detached = ['jobs', 'emails']
    const res = await post(app, '/deploy', { connectionId: 'conn-1' })
    expect(await res.json()).not.toHaveProperty('detachedQueues')
    expect(recordedAuditEvents().map((e) => [e.event, e.detail])).toEqual([
      ['workflow.deploy', 'Production · Detached from queue jobs, emails · Dashboard'],
    ])
  })

  it('writes the library versions it bundled with the deployment, both ways of deploying', async () => {
    const stepCode = "import { score } from '#modules/lead-scoring'\nreturn score()"
    const version = await mockDb.createVersion({
      id: 'v-2',
      workflowId: 'wf-1',
      ir: JSON.stringify({
        ...validIR,
        nodes: [{ ...validIR.nodes[0], data: { code: stepCode } }],
      }),
    })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: version.id })
    vi.spyOn(mockDb, 'resolveLibraryBundle').mockResolvedValue({
      truncated: false,
      oversize: false,
      items: [
        {
          id: 'lib-1',
          kind: 'module',
          slug: 'lead-scoring',
          name: 'Lead scoring',
          workspaceId: null,
          version: '1.4.1',
          files: [
            { path: 'index.ts', source: 'export const score = () => 1\n', hash: 'h', size: 29 },
          ],
          imports: [],
          importers: [null],
        },
      ],
    })
    const created = vi.spyOn(mockDb, 'startDeployment')
    expect((await post(app, '/deploy', { connectionId: 'conn-1' })).status).toBe(200)
    await (await post(app, '/deploy-stream', { connectionId: 'conn-1' })).text()
    expect(created.mock.calls.map(([data]) => data.libraryVersions)).toEqual([
      [{ itemId: 'lib-1', slug: 'lead-scoring', version: '1.4.1' }],
      [{ itemId: 'lib-1', slug: 'lead-scoring', version: '1.4.1' }],
    ])
    vi.restoreAllMocks()
  })

  it('records who deployed, both ways of deploying', async () => {
    await post(app, '/deploy', { connectionId: 'conn-1' })
    await (await post(app, '/deploy-stream', { connectionId: 'conn-1' })).text()
    expect(storedDeployments('wf-1').map((d) => d.createdBy)).toEqual([TEST_USER_ID, TEST_USER_ID])
  })

  it('keeps deploying, and records the deploy, after the page leaves mid-stream', async () => {
    let release!: () => void
    deployGate = new Promise((resolve) => (release = resolve))
    const stream = await post(app, '/deploy-stream', { connectionId: 'conn-1' })
    const reader = stream.body!.getReader()
    await reader.read()
    // The browser goes away: later progress writes have no one to reach.
    await reader.cancel()
    release()
    await vi.waitFor(async () => {
      const { data } = await mockDb.listDeploymentsByWorkflow('wf-1')
      expect(data.map((d) => d.status)).toEqual(['success'])
    })
  })

  it('answers a provider crash with a generic reason, never its text', async () => {
    outcome.throws = true
    const stream = await post(app, '/deploy-stream', { connectionId: 'conn-1' })
    const body = await stream.text()
    expect(body).toContain('The deploy failed unexpectedly.')
    expect(body).not.toContain('/srv/build')
    expect(body).not.toContain('wrangler failed')
  })

  it('keeps the settings a deploy went out with only when it went live, and with the row that says so', async () => {
    const stored = async () => (await mockDb.getDeploymentConfig('wf-1', 'conn-1'))?.config ?? null
    const keeping = { connectionId: 'conn-1', saveConfig: true }
    outcome.success = false
    await post(app, '/deploy', { ...keeping, config: { customDomains: ['failed.example.com'] } })
    expect(await stored()).toBeNull()

    // The row could not be settled: the settings are not stored without it.
    outcome.success = true
    const unsettled = vi.spyOn(mockDb, 'settleDeployment').mockRejectedValueOnce(new Error('down'))
    expect((await post(app, '/deploy', keeping)).status).toBe(200)
    unsettled.mockRestore()
    expect(await stored()).toBeNull()
    // That row still reads as running, and a workflow deploys one at a time:
    // the next deploy waits for it to settle (here), or to go stale.
    expect((await post(app, '/deploy', keeping)).status).toBe(409)
    const running = storedDeployments('wf-1').find(
      (d) => d.status !== 'success' && d.status !== 'failed',
    )!
    await mockDb.settleDeployment(running.id, { status: 'failed', serviceName: '', error: 'down' })
    expect(await stored()).toBeNull()

    expect((await post(app, '/deploy', keeping)).status).toBe(200)
    expect(await stored()).not.toBeNull()
    expect(storedDeployments('wf-1').map((d) => d.status)).toContain('success')
  })

  it('lays a deploy’s settings over the saved ones, for that deploy alone unless asked to keep them', async () => {
    const saved = {
      routes: [{ pattern: 'api.example.com/*', zoneName: 'example.com' }],
      customDomains: ['hooks.example.com'],
      bindings: { KV_USERS: { kind: 'kv', resourceId: 'ns-1' } },
    }
    await mockDb.upsertDeploymentConfig({
      id: 'dc-1',
      workflowId: 'wf-1',
      connectionId: 'conn-1',
      provider: 'cloudflare',
      config: JSON.stringify(saved),
    })
    const stored = async () =>
      JSON.parse((await mockDb.getDeploymentConfig('wf-1', 'conn-1'))!.config) as Record<
        string,
        unknown
      >
    // The settings the deploy the response names went out with.
    const wentOut = async (res: Response) => {
      const { id } = (await res.json()) as { id: string }
      const row = storedDeployments('wf-1').find((d) => d.id === id)!
      return JSON.parse(row.configSnapshot!) as Record<string, unknown>
    }

    // One setting sent: the saved routes, domains and mappings still go out, and stay saved as they were.
    const once = await post(app, '/deploy', {
      connectionId: 'conn-1',
      config: { workersDev: true },
    })
    expect(once.status).toBe(200)
    expect(await wentOut(once)).toMatchObject({ ...saved, workersDev: true })
    expect(await stored()).toEqual(saved)

    // Null hands a setting back to the default, here for this deploy alone.
    const unset = await post(app, '/deploy', {
      connectionId: 'conn-1',
      config: { customDomains: null },
    })
    const unsetWent = await wentOut(unset)
    expect(unsetWent).not.toHaveProperty('customDomains')
    expect(unsetWent).toMatchObject({ routes: saved.routes, bindings: saved.bindings })
    expect(await stored()).toEqual(saved)

    // Asked to keep them, the account's settings become what went out.
    await post(app, '/deploy', {
      connectionId: 'conn-1',
      saveConfig: true,
      config: { customDomains: null, bindings: { KV_CACHE: { kind: 'kv', resourceId: 'ns-2' } } },
    })
    expect(await stored()).toMatchObject({
      routes: saved.routes,
      bindings: { ...saved.bindings, KV_CACHE: { kind: 'kv', resourceId: 'ns-2' } },
    })
    expect(await stored()).not.toHaveProperty('customDomains')
  })

  it('records nothing for a deploy that failed', async () => {
    outcome.success = false
    expect((await post(app, '/deploy', { connectionId: 'conn-1' })).status).toBe(500)
    expect(recordedAuditEvents()).toEqual([])
  })

  // Uploaded, then refused at a later step: the Worker was on the account, and with no deploy live
  // nothing here could take it down.
  describe('a deploy that failed after its upload began', () => {
    const failAfterUpload = async () => {
      outcome.success = false
      outcome.uploads = true
      const res = await post(app, '/deploy', { connectionId: 'conn-1' })
      return (await res.json()) as { error: string }
    }

    it('deletes the Worker it may have left, when no deploy of the workflow is live', async () => {
      expect((await failAfterUpload()).error).toBe('boom')
      expect(destroyed).toEqual(['awaitstep-wf-1'])
    })

    it('says the Worker may still be there when it could not be deleted, and keeps that with the deploy', async () => {
      outcome.destroys = false
      const said =
        'boom The Worker "awaitstep-wf-1" may still be on the account: deploy again, or delete it in Cloudflare.'
      expect((await failAfterUpload()).error).toBe(said)
      const rows = (await mockDb.listDeploymentsByWorkflow('wf-1')).data
      expect(rows.map((d) => [d.status, d.error])).toEqual([['failed', said]])
    })

    it('leaves the Worker of a deploy that is live: a take down reaches that one', async () => {
      expect((await post(app, '/deploy', { connectionId: 'conn-1' })).status).toBe(200)
      await failAfterUpload()
      expect(destroyed).toEqual([])
    })

    const another = (id: string, accountId: string) =>
      mockDb.createConnection({
        id,
        organizationId: TEST_ORG_ID,
        createdBy: TEST_USER_ID,
        provider: 'cloudflare',
        name: id,
        credentials: JSON.stringify({ accountId, apiToken: 'token' }),
      })

    // Live on another account only: no take down there reaches this one, and none here has a deploy to act on.
    it('deletes the Worker it left on this account when the workflow is live on another', async () => {
      await another('conn-2', 'acct-2')
      expect((await post(app, '/deploy', { connectionId: 'conn-2' })).status).toBe(200)
      await failAfterUpload()
      expect(destroyed).toEqual(['awaitstep-wf-1'])
    })

    // The Worker goes by the workflow's id on the account: another connection's live deploy there is it.
    it('leaves a Worker another connection to the same account has live', async () => {
      await another('conn-2', 'acct')
      expect((await post(app, '/deploy', { connectionId: 'conn-2' })).status).toBe(200)
      await failAfterUpload()
      expect(destroyed).toEqual([])
    })

    it('deletes nothing when the deploy failed before its upload', async () => {
      outcome.success = false
      await post(app, '/deploy', { connectionId: 'conn-1' })
      expect(destroyed).toEqual([])
    })
  })

  it('records a takedown that succeeded', async () => {
    // Takedown goes only through an account the workflow went out with.
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
    expect((await post(app, '/takedown', { connectionId: 'conn-1' })).status).toBe(200)
    expect(
      recordedAuditEvents().map((e) => [e.event, e.kind, e.action, e.target, e.detail]),
    ).toEqual([
      ['workflow.takedown', 'danger', 'took down', 'Lead enrichment', 'Production · Dashboard'],
    ])
    outcome.destroys = false
    await post(app, '/takedown', { connectionId: 'conn-1' })
    expect(recordedAuditEvents()).toHaveLength(1)
  })

  // A token that no longer works, or an account that is gone: what is recorded as live there would
  // hold back every delete for good.
  it('records a take down the account refused only when asked to forget it, saying the worker was left', async () => {
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
    outcome.destroys = false
    const refused = await post(app, '/takedown', { connectionId: 'conn-1' })
    expect(refused.status).toBe(500)
    expect((await mockDb.listLiveDeployments('wf-1')).map((l) => l.id)).toEqual(['conn-1'])
    expect(recordedAuditEvents()).toEqual([])

    const forgotten = await post(app, '/takedown', { connectionId: 'conn-1', forget: true })
    expect(forgotten.status).toBe(200)
    expect(await forgotten.json()).toEqual({ success: true, left: true })
    // The provider was still asked first.
    expect(destroyed).toEqual(['awaitstep-wf-1', 'awaitstep-wf-1'])
    expect(await mockDb.listLiveDeployments('wf-1')).toEqual([])
    expect(recordedAuditEvents().map((e) => [e.event, e.action, e.detail])).toEqual([
      [
        'workflow.takedown.forgotten',
        'removed without taking down',
        'Production · Left awaitstep-wf-1 on the account · The account answered: Forbidden · Dashboard',
      ],
    ])
  })

  // sc-647: credentials saved under another encryption key can't be read. The take down crashed before
  // "remove it here" was looked at, the account couldn't be deleted while deployed, and its token
  // couldn't be replaced: nothing short of deleting the workflow got out.
  it('never asks the provider with credentials it can’t read, and records the deploy as down when asked to forget it', async () => {
    await mockDb.createConnection({
      id: 'conn-old',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Old account',
      credentials: 'v1:sealed-under-another-key',
    })
    await mockDb.createDeployment({
      id: 'dep-old',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-old',
      serviceName: 'svc',
      status: 'success',
    })
    const refused = await post(app, '/takedown', { connectionId: 'conn-old' })
    expect(refused.status).toBe(422)
    expect(await refused.json()).toEqual({ success: false, error: UNREADABLE_CREDENTIALS })
    expect((await mockDb.listLiveDeployments('wf-1')).map((l) => l.id)).toEqual(['conn-old'])

    const forgotten = await post(app, '/takedown', { connectionId: 'conn-old', forget: true })
    expect(forgotten.status).toBe(200)
    expect(await forgotten.json()).toEqual({ success: true, left: true })
    expect(destroyed).toEqual([])
    expect(await mockDb.listLiveDeployments('wf-1')).toEqual([])
    expect(recordedAuditEvents().map((e) => [e.event, e.detail])).toEqual([
      [
        'workflow.takedown.forgotten',
        'Old account · Left awaitstep-wf-1 on the account · Its saved credentials couldn’t be read · Dashboard',
      ],
    ])
  })

  it('answers a take down whose provider call threw without its message, and records it when asked to forget it', async () => {
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
    outcome.destroys = 'throws'
    const refused = await post(app, '/takedown', { connectionId: 'conn-1' })
    expect(refused.status).toBe(500)
    expect(await refused.json()).toEqual({ success: false, error: TAKEDOWN_FAILED })
    expect((await mockDb.listLiveDeployments('wf-1')).map((l) => l.id)).toEqual(['conn-1'])

    const forgotten = await post(app, '/takedown', { connectionId: 'conn-1', forget: true })
    expect(await forgotten.json()).toEqual({ success: true, left: true })
    expect(await mockDb.listLiveDeployments('wf-1')).toEqual([])
  })

  it('refuses a project member who asks to forget a deployment', async () => {
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
    setTestOrgRole('member')
    outcome.destroys = false
    const res = await app.request(`/api/workflows/wf-1/takedown?projectId=${TEST_PROJECT_ID}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ connectionId: 'conn-1', forget: true }),
    })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({
      error: 'Only project admins and organization owners can do this',
    })
    expect(destroyed).toEqual([])
    expect((await mockDb.listLiveDeployments('wf-1')).map((l) => l.id)).toEqual(['conn-1'])
  })

  // It lifts what holds back every delete above the workflow: a key may take down, never forget.
  it('refuses a key that asks to forget a deployment, and still lets it take one down', async () => {
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
    const KEY = 'ask_forget_test_key_0123456789abcdef'
    await mockDb.createApiKey({
      id: 'key-1',
      level: 'project',
      organizationId: TEST_ORG_ID,
      projectIds: [TEST_PROJECT_ID],
      createdBy: TEST_USER_ID,
      name: 'key',
      keyHash: await hashApiKey(KEY),
      keyPrefix: KEY.slice(0, 8),
      scopes: '[]',
      permissions: JSON.stringify({ workflows: ['read', 'deploy'] }),
      expiresAt: null,
    })
    const asKey = (body: unknown) =>
      app.request('/api/workflows/wf-1/takedown', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
        body: JSON.stringify(body),
      })
    outcome.destroys = false
    const refused = await asKey({ connectionId: 'conn-1', forget: true })
    expect(refused.status).toBe(403)
    expect(destroyed).toEqual([])
    expect((await mockDb.listLiveDeployments('wf-1')).map((l) => l.id)).toEqual(['conn-1'])
    outcome.destroys = true
    expect((await asKey({ connectionId: 'conn-1' })).status).toBe(200)
  })

  it('takes a reachable account down as ever when asked to forget it', async () => {
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
    const res = await post(app, '/takedown', { connectionId: 'conn-1', forget: true })
    expect(await res.json()).toEqual({ success: true })
    expect(recordedAuditEvents().map((e) => e.event)).toEqual(['workflow.takedown'])
  })

  it('takes down on one account only, keeping its rows as history, the other account live and the saved version', async () => {
    await mockDb.createConnection({
      id: 'conn-2',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Staging',
      credentials: JSON.stringify({ accountId: 'acct2', apiToken: 'token2' }),
    })
    for (const [id, connectionId] of [
      ['dep-1', 'conn-1'],
      ['dep-2', 'conn-2'],
    ]) {
      await mockDb.createDeployment({
        id: id!,
        workflowId: 'wf-1',
        versionId: 'v-1',
        versionNumber: 1,
        connectionId,
        serviceName: 'svc',
        status: 'success',
      })
    }
    expect((await post(app, '/takedown', { connectionId: 'conn-1' })).status).toBe(200)
    const { data } = await mockDb.listDeploymentsByWorkflow('wf-1')
    expect(Object.fromEntries(data.map((d) => [d.id, [d.status, d.version]]))).toEqual({
      'dep-1': ['taken_down', 1],
      'dep-2': ['success', 1],
    })
    expect(Object.fromEntries(storedDeployments('wf-1').map((d) => [d.id, d.takenDownBy]))).toEqual(
      { 'dep-1': TEST_USER_ID, 'dep-2': null },
    )
    expect((await mockDb.getWorkflowById('wf-1'))?.currentVersionId).toBe('v-1')
    // Only the other account is live: a trigger on the taken-down one is refused.
    expect((await mockDb.listLiveDeployments('wf-1')).map((l) => l.id)).toEqual(['conn-2'])
    expect((await post(app, '/trigger', { connectionId: 'conn-1', params: {} })).status).toBe(404)
  })

  it('tells the project’s other workspaces of a shared workflow’s deploy, filed at the project', async () => {
    const wf = (await mockDb.getWorkflowById('wf-1'))!
    await mockDb.setWorkflowShared('wf-1', wf.workspaceId!, TEST_USER_ID, true)
    await post(app, '/deploy', { connectionId: 'conn-1' })
    expect(sentNotifications()).toHaveLength(1)
    expect(sentNotifications()[0]).toMatchObject({
      event: 'workflow.deploy.shared',
      kind: 'deploy',
      needsAction: false,
      organizationId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      workspaceId: null,
      meta: { workflow: 'Lead enrichment', version: 1 },
      recipients: {
        otherWorkspaceAdmins: { projectId: TEST_PROJECT_ID, workspaceId: wf.workspaceId },
      },
      excludeUserId: TEST_USER_ID,
      onRepeat: 'fold',
    })
    // One row a workflow an hour: a second deploy folds into it.
    await post(app, '/deploy', { connectionId: 'conn-1' })
    expect(sentNotifications()[1]!.groupKey).toBe(sentNotifications()[0]!.groupKey)
    expect(sentNotifications()[0]!.groupKey).toMatch(
      /^workflow\.deploy\.shared:wf-1:\d{4}-\d{2}-\d{2}T\d{2}$/,
    )
  })

  it('tells nobody of a deploy of an unshared workflow, or one that failed', async () => {
    await post(app, '/deploy', { connectionId: 'conn-1' })
    const wf = (await mockDb.getWorkflowById('wf-1'))!
    await mockDb.setWorkflowShared('wf-1', wf.workspaceId!, TEST_USER_ID, true)
    outcome.success = false
    await post(app, '/deploy', { connectionId: 'conn-1' })
    expect(sentNotifications()).toEqual([])
  })
})
