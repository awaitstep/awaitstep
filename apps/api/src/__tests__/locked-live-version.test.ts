import { beforeEach, describe, expect, it, vi } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import {
  createTestApp,
  FakeTestSessionRunner,
  mockDb,
  recordedAuditEvents,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  patchStoredVersion,
  storedVersion,
} from './helpers.js'

// A locked live version protects what is live: take down is refused before the
// worker is touched, delete in the route and in its statement, and a refused
// delete leaves test sessions alone. Each refusal is in the audit log.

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

const destroyed: string[] = []
/** Runs while the provider destroys the worker: what can happen meanwhile. */
let duringDestroy: (() => Promise<void>) | null = null

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'destroy') {
            return async (name: string) => {
              destroyed.push(name)
              await duringDestroy?.()
              return { success: true }
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const url = (path: string) => `/api/workflows/wf-1${path}?projectId=${TEST_PROJECT_ID}`

describe('a locked live version', () => {
  let app: ReturnType<typeof createTestApp>
  let runner: FakeTestSessionRunner

  beforeEach(async () => {
    resetStore()
    vi.restoreAllMocks()
    destroyed.length = 0
    duringDestroy = null
    runner = new FakeTestSessionRunner()
    app = createTestApp({ testSessionRunner: runner })
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', ir: JSON.stringify(validIR) })
    await mockDb.createVersion({ id: 'v-2', workflowId: 'wf-1', ir: JSON.stringify(validIR) })
    await mockDb.updateWorkflow('wf-1', { currentVersionId: 'v-2' })
    patchStoredVersion('v-1', { locked: 1 })
    for (const [id, name] of [
      ['conn-1', 'Production'],
      ['conn-2', 'Staging'],
    ]) {
      await mockDb.createConnection({
        id: id!,
        organizationId: TEST_ORG_ID,
        createdBy: TEST_USER_ID,
        provider: 'cloudflare',
        name: name!,
        credentials: JSON.stringify({ accountId: id, apiToken: 'token' }),
      })
    }
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'svc',
      status: 'success',
    })
  })

  function postTakedown(connectionId: string, headers: Record<string, string> = {}) {
    return app.request(url('/takedown'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ connectionId }),
    })
  }

  it('refuses a take down on an account whose live version is locked, changing nothing', async () => {
    const res = await postTakedown('conn-1')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'Version 1 is locked on Production. Unlock it in the dashboard before taking it down.',
    })
    expect(destroyed).toEqual([])
    const { data } = await mockDb.listDeploymentsByWorkflow('wf-1')
    expect(data.map((d) => [d.id, d.status])).toEqual([['dep-1', 'success']])
    expect(recordedAuditEvents()).toEqual([
      expect.objectContaining({
        event: 'workflow.takedown.blocked',
        action: 'tried to take down',
        target: 'Lead enrichment v1',
        detail: expect.stringMatching(/^Production · Blocked: Its live version is locked/),
      }),
    ])
  })

  it('records a take down whose worker is gone even if a lock was set meanwhile', async () => {
    patchStoredVersion('v-1', { locked: 0 })
    duringDestroy = async () => {
      patchStoredVersion('v-1', { locked: 1 })
    }
    const res = await postTakedown('conn-1')
    expect(res.status).toBe(200)
    expect(destroyed).toHaveLength(1)
    const { data } = await mockDb.listDeploymentsByWorkflow('wf-1')
    expect(data.map((d) => [d.id, d.status])).toEqual([['dep-1', 'taken_down']])
    expect(recordedAuditEvents().map((e) => e.event)).toEqual(['workflow.takedown'])
  })

  it('still takes another account down while one account is locked', async () => {
    await mockDb.createDeployment({
      id: 'dep-2',
      workflowId: 'wf-1',
      versionId: 'v-2',
      versionNumber: 2,
      connectionId: 'conn-2',
      serviceName: 'svc',
      status: 'success',
    })
    const res = await postTakedown('conn-2')
    expect(res.status).toBe(200)
    expect(destroyed).toHaveLength(1)
    const { data } = await mockDb.listDeploymentsByWorkflow('wf-1')
    expect(Object.fromEntries(data.map((d) => [d.id, d.status]))).toEqual({
      'dep-1': 'success',
      'dep-2': 'taken_down',
    })
  })

  it('takes the account down after its version is unlocked', async () => {
    patchStoredVersion('v-1', { locked: 0 })
    const res = await postTakedown('conn-1')
    expect(res.status).toBe(200)
    const { data } = await mockDb.listDeploymentsByWorkflow('wf-1')
    expect(data[0].status).toBe('taken_down')
  })

  it('answers 200 when another take down already did the work', async () => {
    patchStoredVersion('v-1', { locked: 0 })
    const actual = mockDb.takeDownDeploymentsOnConnection.bind(mockDb)
    vi.spyOn(mockDb, 'takeDownDeploymentsOnConnection').mockImplementationOnce(
      async (workflowId, connectionId, before, takenDownBy) => {
        await actual(workflowId, connectionId, before, takenDownBy)
        return false
      },
    )
    const res = await postTakedown('conn-1')
    expect(res.status).toBe(200)
    expect(recordedAuditEvents()).toEqual([])
  })

  it('refuses a delete while a locked version is live or it is deployed at all, keeps its test sessions, then deletes once taken down', async () => {
    const start = await app.request(url('/test-sessions'), { method: 'POST' })
    expect(start.status, await start.clone().text()).toBe(201)
    const { session } = (await start.json()) as { session: { id: string } }

    const refused = await app.request(url(''), { method: 'DELETE' })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toEqual({
      error: 'A live version is locked. Unlock it in the dashboard before deleting.',
    })
    expect(runner.stopped).toEqual([])
    expect(await mockDb.getWorkflowById('wf-1')).not.toBeNull()
    expect(storedVersion('v-1')).not.toBeNull()
    expect(recordedAuditEvents()).toEqual([
      expect.objectContaining({
        event: 'workflow.delete.blocked',
        action: 'tried to delete the workflow',
        target: 'Lead enrichment',
        detail: expect.stringMatching(/^Blocked: A live version is locked/),
      }),
    ])

    // Unlocked, it is still deployed: deleted now, its worker would run on with nothing left to take it down.
    patchStoredVersion('v-1', { locked: 0 })
    const deployed = await app.request(url(''), { method: 'DELETE' })
    expect(deployed.status).toBe(409)
    expect(await deployed.json()).toEqual({
      error: 'It is still deployed. Take it down from every account first.',
    })
    expect(runner.stopped).toEqual([])
    expect(await mockDb.getWorkflowById('wf-1')).not.toBeNull()
    expect(recordedAuditEvents().at(-1)).toMatchObject({
      event: 'workflow.delete.blocked',
      detail: expect.stringMatching(/^Blocked: It is still deployed/),
    })

    expect((await postTakedown('conn-1')).status).toBe(200)
    const deleted = await app.request(url(''), { method: 'DELETE' })
    expect(deleted.status).toBe(200)
    expect(runner.stopped).toEqual([session.id])
    expect(await mockDb.getWorkflowById('wf-1')).toBeNull()
  })

  it('still refuses the delete when a lock lands after the first check', async () => {
    vi.spyOn(mockDb, 'getWorkflowDeleteBlock').mockResolvedValueOnce('none')
    const res = await app.request(url(''), { method: 'DELETE' })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: 'A live version is locked. Unlock it in the dashboard before deleting.',
    })
    expect(await mockDb.getWorkflowById('wf-1')).not.toBeNull()
    expect(recordedAuditEvents().map((e) => e.event)).toEqual(['workflow.delete.blocked'])
  })

  it('limits refused deletes, so they cannot flood the audit log', async () => {
    for (let i = 0; i < 30; i++) {
      expect((await app.request(url(''), { method: 'DELETE' })).status).toBe(400)
    }
    expect((await app.request(url(''), { method: 'DELETE' })).status).toBe(429)
    expect(recordedAuditEvents()).toHaveLength(30)
  })

  it('answers 404 when another delete already removed it', async () => {
    vi.spyOn(mockDb, 'getWorkflowDeleteBlock').mockResolvedValueOnce('none')
    vi.spyOn(mockDb, 'deleteWorkflow').mockResolvedValueOnce('missing')
    const res = await app.request(url(''), { method: 'DELETE' })
    expect(res.status).toBe(404)
    expect(recordedAuditEvents()).toEqual([])
  })

  it('gives an access key the same refusals', async () => {
    const key = 'ask_locked-live-version'
    await mockDb.createApiKey({
      id: 'key-1',
      level: 'project',
      organizationId: TEST_ORG_ID,
      projectIds: [TEST_PROJECT_ID],
      createdBy: TEST_USER_ID,
      name: 'key',
      keyHash: await hashApiKey(key),
      keyPrefix: key.slice(0, 8),
      scopes: '["read"]',
      permissions: JSON.stringify(presetPermissions('project', 'full')),
      expiresAt: null,
    })
    const headers = { Authorization: `Bearer ${key}` }

    const takedown = await postTakedown('conn-1', headers)
    expect(takedown.status).toBe(400)
    expect((await takedown.json()).error).toBe(
      'Version 1 is locked on Production. Unlock it in the dashboard before taking it down.',
    )

    const remove = await app.request(url(''), { method: 'DELETE', headers })
    expect(remove.status).toBe(400)
    expect((await remove.json()).error).toBe(
      'A live version is locked. Unlock it in the dashboard before deleting.',
    )
  })
})
