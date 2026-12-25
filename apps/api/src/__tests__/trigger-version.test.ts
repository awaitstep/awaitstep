import { describe, it, expect, beforeEach, vi } from 'vitest'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import {
  createTestApp,
  dropFromProject,
  mockDb,
  recordedRuns,
  removeStoredVersion,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

// A run records the version deployed on the account it went to. The provider is
// real except for the call that would reach Cloudflare.

const triggeredUnder = vi.hoisted(() => ({
  names: [] as string[],
  params: [] as unknown[],
  instanceIds: [] as Array<string | undefined>,
  events: [] as unknown[],
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'trigger') {
            return (
              _id: string,
              params: unknown,
              config: { options?: Record<string, unknown> },
              options?: { instanceId?: string },
            ) => {
              triggeredUnder.names.push(String(config.options?.['workflowName']))
              triggeredUnder.params.push(params)
              triggeredUnder.instanceIds.push(options?.instanceId)
              // A new id each time, as a provider gives: a workflow has one run per instance.
              const made = `inst-${triggeredUnder.instanceIds.length}`
              return Promise.resolve({ instanceId: options?.instanceId ?? made })
            }
          }
          if (property === 'sendEvent') {
            return (input: { instanceId: string; type: string; payload: unknown }) => {
              triggeredUnder.events.push(input)
              return Promise.resolve()
            }
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const post = (app: ReturnType<typeof createTestApp>, path: string, body: unknown) =>
  app.request(`/api/workflows/wf-1${path}?projectId=${TEST_PROJECT_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const trigger = (
  app: ReturnType<typeof createTestApp>,
  connectionId: string,
  params: unknown = {},
) => post(app, '/trigger', { connectionId, params })

async function account(id: string, name: string) {
  await mockDb.createConnection({
    id,
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    provider: 'cloudflare',
    name,
    credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
  })
}

async function deployed(id: string, versionId: string, connectionId: string) {
  await mockDb.createDeployment({
    id,
    workflowId: 'wf-1',
    versionId,
    versionNumber: Number(versionId.slice(2)),
    connectionId,
    serviceName: 'svc',
    deployedName: 'awaitstep-wf-1',
    status: 'success',
  })
}

describe('POST /workflows/:id/trigger records the deployed version', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    triggeredUnder.names = []
    triggeredUnder.params = []
    triggeredUnder.instanceIds = []
    triggeredUnder.events = []
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', ir: '{}' })
    await mockDb.createVersion({ id: 'v-2', workflowId: 'wf-1', ir: '{}' })
    // v-2 is the latest save.
    await mockDb.updateWorkflow('wf-1', { currentVersionId: 'v-2' })
    await account('conn-a', 'Production')
    await account('conn-b', 'Staging')
  })

  it('starts the run under the name the deploy gave it, after a rename', async () => {
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-a',
      serviceName: 'awaitstep-wf-1',
      deployedName: 'awaitstep-wf-1',
      status: 'success',
    })
    await mockDb.updateWorkflow('wf-1', { name: 'Leads, renamed' })
    expect((await trigger(app, 'conn-a')).status).toBe(201)
    expect(triggeredUnder.names).toEqual(['awaitstep-wf-1'])
  })

  it('records the version deployed there, not a later save', async () => {
    await deployed('dep-1', 'v-1', 'conn-a')
    const res = await trigger(app, 'conn-a')
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ versionId: 'v-1', versionNumber: 1 })
  })

  it('records each account’s own version', async () => {
    await deployed('dep-1', 'v-1', 'conn-a')
    await deployed('dep-2', 'v-2', 'conn-b')
    expect((await (await trigger(app, 'conn-a')).json()).versionId).toBe('v-1')
    expect((await (await trigger(app, 'conn-b')).json()).versionId).toBe('v-2')
  })

  it('records the newest deploy on an account deployed twice', async () => {
    await deployed('dep-1', 'v-2', 'conn-a')
    await deployed('dep-2', 'v-1', 'conn-a')
    expect((await (await trigger(app, 'conn-a')).json()).versionId).toBe('v-1')
  })

  it('records the number of a deployed version deleted since', async () => {
    await deployed('dep-1', 'v-1', 'conn-a')
    removeStoredVersion('v-1')
    const res = await trigger(app, 'conn-a')
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ versionId: null, versionNumber: 1 })
  })

  it('refuses to trigger or run again on an account taken from the project', async () => {
    await deployed('dep-1', 'v-1', 'conn-a')
    const first = (await (await trigger(app, 'conn-a')).json()) as { id: string }
    dropFromProject('conn-a')
    const again = await post(app, `/runs/${first.id}/run-again`, { connectionId: 'conn-a' })
    for (const res of [await trigger(app, 'conn-a'), again]) {
      expect(res.status).toBe(409)
      expect((await res.json()).error).toContain('isn’t one of the project’s any more')
    }
    expect(triggeredUnder.names).toHaveLength(1)
    expect(recordedRuns('wf-1')).toHaveLength(1)
  })

  it('refuses an account the workflow isn’t deployed on, and records no run', async () => {
    await deployed('dep-1', 'v-1', 'conn-a')
    const res = await trigger(app, 'conn-b')
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('This workflow isn’t deployed with that connection')
    expect(recordedRuns('wf-1')).toEqual([])
  })
})

describe('a run keeps how it was started and its payload', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    triggeredUnder.names = []
    triggeredUnder.params = []
    triggeredUnder.instanceIds = []
    triggeredUnder.events = []
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', ir: '{}' })
    await account('conn-a', 'Production')
    await account('conn-b', 'Staging')
    await deployed('dep-1', 'v-1', 'conn-a')
    await deployed('dep-2', 'v-1', 'conn-b')
  })

  const read = (path: string) =>
    app.request(`/api/workflows/wf-1${path}?projectId=${TEST_PROJECT_ID}`)

  it('records a dashboard start and serves the payload on its own', async () => {
    const run = (await (await trigger(app, 'conn-a', { email: 'a@b.c' })).json()) as {
      id: string
      trigger: string
      hasParams: boolean
    }
    expect(run).toMatchObject({ trigger: 'dashboard', hasParams: true })
    // The run itself carries only the flag, not the payload.
    expect(await (await read(`/runs/${run.id}`)).json()).not.toHaveProperty('params')
    expect(await (await read(`/runs/${run.id}/params`)).json()).toEqual({
      params: { email: 'a@b.c' },
    })
  })

  it('reads no payload for a run started without one', async () => {
    const run = (await (await post(app, '/trigger', { connectionId: 'conn-a' })).json()) as {
      id: string
      hasParams: boolean
    }
    expect(run.hasParams).toBe(false)
    expect(await (await read(`/runs/${run.id}/params`)).json()).toEqual({ params: null })
  })

  it('runs again with the same payload on the same account', async () => {
    const first = (await (await trigger(app, 'conn-a', { n: 1 })).json()) as { id: string }
    const res = await post(app, `/runs/${first.id}/run-again`, { connectionId: 'conn-a' })
    expect(res.status).toBe(201)
    const again = (await res.json()) as { id: string; connectionId: string }
    expect(again.id).not.toBe(first.id)
    expect(again.connectionId).toBe('conn-a')
    expect(triggeredUnder.params).toEqual([{ n: 1 }, { n: 1 }])
  })

  it('runs again under a new instance when the payload named one', async () => {
    const first = (await (
      await trigger(app, 'conn-a', { instanceId: 'order-42', n: 1 })
    ).json()) as {
      id: string
      instanceId: string
    }
    expect(first.instanceId).toBe('order-42')
    const res = await post(app, `/runs/${first.id}/run-again`, { connectionId: 'conn-a' })
    expect(res.status).toBe(201)
    const again = (await res.json()) as { instanceId: string }
    expect(again.instanceId).not.toBe('order-42')
    expect(triggeredUnder.params[1]).toEqual({ instanceId: again.instanceId, n: 1 })
  })

  it('sends a send-event payload to its instance instead of starting a run', async () => {
    const res = await trigger(app, 'conn-a', {
      action: 'send-event',
      instanceId: 'order-42',
      type: 'sunny',
      payload: { hello: 1 },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(triggeredUnder.events).toEqual([
      expect.objectContaining({ instanceId: 'order-42', type: 'sunny', payload: { hello: 1 } }),
    ])
    expect(triggeredUnder.params).toEqual([])
  })

  it('refuses to run again on an account the run wasn’t started on', async () => {
    const first = (await (await trigger(app, 'conn-a', { n: 1 })).json()) as { id: string }
    const res = await post(app, `/runs/${first.id}/run-again`, { connectionId: 'conn-b' })
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe('Run not found')
    expect(triggeredUnder.params).toHaveLength(1)
  })

  it('404s the payload of a run outside the workflow', async () => {
    expect((await read('/runs/nope/params')).status).toBe(404)
  })
})
