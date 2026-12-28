import { beforeEach, describe, expect, it, vi } from 'vitest'
import { presetPermissions, type KeyPermissions } from '@awaitstep/ir'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import {
  createTestApp,
  dropFromProject,
  mockDb,
  recordedRuns,
  resetStore,
  sentNotifications,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  TEST_WORKSPACE_ID,
} from './helpers.js'
import { settingsFor } from './fixtures/deploy-settings.js'

// POST /api/run/:workflowId (D-1): how other systems run a workflow or call a
// function, with an access key. The provider is real except for what would leave
// the machine: Cloudflare's trigger and the function's own HTTP answer.

const provider = vi.hoisted(() => ({
  triggered: [] as Array<{ params: unknown; account: string; instanceId?: string }>,
  /** The retention each started run was given, from the settings it was started with. */
  retention: [] as unknown[],
  triggerFails: false,
  /** Seconds the provider asks a caller to wait: it is at a limit. */
  busyFor: 0,
  refuses: '',
  calls: [] as Array<{
    url: string
    method?: string
    body: string
    contentType: string | null
    instanceId?: string
  }>,
  fail: false,
  /** Instances Cloudflare has; a trigger or a worker that starts a run adds one. */
  instances: new Set<string>(),
  /** What the worker's handler does with the instance id it is handed. */
  workerStarts: false,
  /** Each call to the worker waits until this many have arrived: requests that overlap. */
  holdUntil: 0,
  events: [] as Array<{ instanceId: string; type: string; payload: unknown }>,
  reply: {
    status: 200,
    body: '{"city":"Paris"}' as string | Uint8Array | null,
    contentType: 'application/json',
    headers: {} as Record<string, string>,
  },
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  const { callFunction } = await import('@awaitstep/provider-cloudflare')
  const { InstanceExistsError, ProviderBusyError, RunGoneError, RunRefusedError } =
    await import('@awaitstep/codegen')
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
              config: {
                credentials: { accountId: string }
                options?: { deploymentConfig?: { retention?: unknown } }
              },
              options?: { instanceId?: string },
            ) => {
              provider.retention.push(config.options?.deploymentConfig?.retention)
              if (provider.triggerFails) {
                return Promise.reject(
                  Object.assign(new Error('Could not route to /client/v4/accounts/acct-a/x'), {
                    status: 404,
                  }),
                )
              }
              if (provider.refuses) return Promise.reject(new RunRefusedError(provider.refuses))
              if (provider.busyFor > 0) {
                return Promise.reject(
                  new ProviderBusyError('Too many runs are starting. Try again.', provider.busyFor),
                )
              }
              const named = options?.instanceId
              if (named && provider.instances.has(named)) {
                return Promise.reject(new InstanceExistsError(named))
              }
              provider.triggered.push({
                params,
                account: config.credentials.accountId,
                ...(named && { instanceId: named }),
              })
              const instanceId = named ?? 'inst-1'
              provider.instances.add(instanceId)
              return Promise.resolve({ instanceId })
            }
          }
          if (property === 'hasInstance') {
            return (instanceId: string) => Promise.resolve(provider.instances.has(instanceId))
          }
          if (property === 'sendEvent') {
            return (input: { instanceId: string; type: string; payload: unknown }) => {
              if (!provider.instances.has(input.instanceId)) {
                return Promise.reject(new RunGoneError('instance'))
              }
              provider.events.push({
                instanceId: input.instanceId,
                type: input.type,
                payload: input.payload,
              })
              return Promise.resolve()
            }
          }
          if (property === 'callFunction') {
            return (request: {
              url: string
              body: string | Uint8Array
              contentType?: string
              headers?: Record<string, string>
              method?: 'POST' | 'GET' | 'PUT' | 'PATCH' | 'DELETE'
            }) =>
              callFunction(request, (async (url: string, init: RequestInit) => {
                if (provider.fail) throw new TypeError('fetch failed')
                const headers = init.headers as Record<string, string>
                const instanceId = headers['X-AwaitStep-Instance-Id']
                provider.calls.push({
                  url,
                  ...(init.method !== 'POST' && { method: init.method }),
                  body:
                    init.body instanceof Uint8Array
                      ? new TextDecoder().decode(init.body)
                      : String(init.body),
                  contentType: headers['content-type'] ?? null,
                  ...(instanceId && { instanceId }),
                })
                while (provider.calls.length < provider.holdUntil) {
                  await new Promise((resolve) => setTimeout(resolve, 1))
                }
                // The generated entry hands the id to the handler's startWorkflow.
                if (provider.workerStarts && instanceId) provider.instances.add(instanceId)
                return new Response(provider.reply.body as BodyInit | null, {
                  status: provider.reply.status,
                  headers: {
                    'content-type': provider.reply.contentType,
                    ...provider.reply.headers,
                  },
                })
              }) as unknown as typeof fetch)
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const PROJECT_KEY = 'ask_external-run-project'
const OTHER_WS_KEY = 'ask_external-run-other-ws'
const READ_KEY = 'ask_external-run-read'
const ORG_KEY = 'ask_external-run-org'

async function seedKey(
  id: string,
  secret: string,
  level: 'project' | 'workspace' | 'organization',
  permissions: KeyPermissions,
) {
  const common = {
    id,
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    name: id,
    keyHash: await hashApiKey(secret),
    keyPrefix: secret.slice(0, 8),
    scopes: '["read","write","deploy"]',
    permissions: JSON.stringify(permissions),
  }
  if (level === 'organization') await mockDb.createApiKey({ ...common, level })
  else if (level === 'project') {
    await mockDb.createApiKey({ ...common, level, projectIds: [TEST_PROJECT_ID] })
  } else {
    await mockDb.createApiKey({
      ...common,
      level,
      projectId: TEST_PROJECT_ID,
      workspaceIds: ['ws-other'],
    })
  }
}

async function account(id: string, accountId: string) {
  await mockDb.createConnection({
    id,
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    provider: 'cloudflare',
    name: id,
    credentials: JSON.stringify({ accountId, apiToken: 'token' }),
  })
}

/** A successful deploy of `workflowId` on `connectionId`, made at `at`. */
async function deployed(
  workflowId: string,
  connectionId: string,
  at: string,
  serviceUrl?: string,
  status = 'success',
) {
  const row = await mockDb.createDeployment({
    id: `dep-${workflowId}-${connectionId}-${at}`,
    workflowId,
    versionId: 'v-1',
    versionNumber: 1,
    connectionId,
    serviceName: 'svc',
    serviceUrl,
    configSnapshot: settingsFor(serviceUrl),
    // Every workflow deploy records its name there; a function has none.
    ...(!workflowId.startsWith('fn-') && { deployedName: `awaitstep-${workflowId}` }),
    status,
  })
  // The fake stamps now; the account choice orders by when each deploy was made.
  row.createdAt = at
}

function run(
  app: ReturnType<typeof createTestApp>,
  path: string,
  init: { key?: string; body?: string; contentType?: string } = {},
) {
  const headers: Record<string, string> = {
    'Content-Type': init.contentType ?? 'application/json',
  }
  if (init.key) headers.Authorization = `Bearer ${init.key}`
  return app.request(`/api/run/${path}`, { method: 'POST', headers, body: init.body ?? '' })
}

/** The dashboard's Run again on a run of wf-1 on conn-a, with a session. */
function runAgainOn(app: ReturnType<typeof createTestApp>, runId: string) {
  return app.request(`/api/workflows/wf-1/runs/${runId}/run-again?projectId=${TEST_PROJECT_ID}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ connectionId: 'conn-a' }),
  })
}

describe('POST /api/run/:workflowId', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    provider.triggered = []
    provider.retention = []
    provider.triggerFails = false
    provider.calls = []
    provider.fail = false
    provider.instances = new Set()
    provider.workerStarts = false
    provider.holdUntil = 0
    provider.events = []
    provider.reply = {
      status: 200,
      body: '{"city":"Paris"}',
      contentType: 'application/json',
      headers: {},
    }
    app = createTestApp()
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Lead enrichment',
    })
    await mockDb.createWorkflow({
      id: 'fn-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Normalise address',
      kind: 'script',
    })
    await mockDb.createWorkspace(
      { id: 'ws-other', projectId: TEST_PROJECT_ID, name: 'Other', slug: 'other' },
      [],
    )
    await account('conn-a', 'acct-a')
    await account('conn-b', 'acct-b')
    await seedKey('key-project', PROJECT_KEY, 'project', presetPermissions('project', 'full'))
    await seedKey('key-other-ws', OTHER_WS_KEY, 'workspace', presetPermissions('workspace', 'full'))
    await seedKey('key-read', READ_KEY, 'project', presetPermissions('project', 'read'))
    await seedKey('key-org', ORG_KEY, 'organization', presetPermissions('organization', 'full'))
  })

  describe('a workflow', () => {
    it('starts a run with the retention of the deploy live there, not the settings saved since', async () => {
      const live = { successRetention: '1 day', errorRetention: '2 days' }
      await mockDb.createDeployment({
        id: 'dep-live',
        workflowId: 'wf-1',
        versionId: 'v-1',
        versionNumber: 1,
        connectionId: 'conn-a',
        serviceName: 'svc',
        deployedName: 'awaitstep-wf-1',
        // As a deploy records it: the settings it went out with, and its step manifest.
        configSnapshot: JSON.stringify({ retention: live, stepManifest: { steps: [] } }),
        status: 'success',
      })
      // Saved for the next deploy, or sent with this one alone: not what is running there.
      await mockDb.upsertDeploymentConfig({
        id: 'dc-a',
        workflowId: 'wf-1',
        connectionId: 'conn-a',
        provider: 'cloudflare',
        config: JSON.stringify({
          retention: { successRetention: '30 days', errorRetention: '30 days' },
        }),
      })
      expect((await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })).status).toBe(201)
      expect(provider.retention).toEqual([live])
    })

    it('starts a run with the body as its params and answers 201', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"a":1}' })
      expect(res.status).toBe(201)
      const body = (await res.json()) as Record<string, unknown>
      expect(body).toEqual({ runId: expect.any(String), instanceId: 'inst-1', status: 'queued' })
      expect(provider.triggered).toEqual([{ params: { a: 1 }, account: 'acct-a' }])

      const data = recordedRuns('wf-1')
      expect(data).toHaveLength(1)
      expect(data[0]).toMatchObject({
        id: body.runId,
        connectionId: 'conn-a',
        trigger: 'api',
        params: '{"a":1}',
        status: 'queued',
      })
    })

    it('starts a run with no params when the body is empty', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      const res = await run(app, 'wf-1', { key: PROJECT_KEY })
      expect(res.status).toBe(201)
      expect(provider.triggered).toEqual([{ params: undefined, account: 'acct-a' }])
      expect(recordedRuns('wf-1')[0]?.params).toBeNull()
    })

    it('answers 502 when the provider won’t start it, records nothing, and keeps its text back', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      provider.triggerFails = true
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(502)
      const { error } = (await res.json()) as { error: string }
      expect(error).toBe('Cloudflare refused to start the run (HTTP 404). Nothing was recorded.')
      expect(error).not.toContain('acct-a')
      expect(recordedRuns('wf-1')).toEqual([])
    })

    it('refuses a body that is not JSON, and records nothing', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: 'not json' })
      expect(res.status).toBe(400)
      expect(provider.triggered).toEqual([])
      expect(recordedRuns('wf-1')).toEqual([])
    })

    it('refuses a body over 100 KB', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      const body = JSON.stringify({ blob: 'x'.repeat(102_400) })
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      expect(res.status).toBe(400)
      expect(((await res.json()) as { error: string }).error).toBe('The body must be under 100 KB')
      expect(provider.triggered).toEqual([])
    })
  })

  describe('a workflow without a URL of its own (direct)', () => {
    beforeEach(async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
    })

    it('starts the instance the body names, keeping instanceId in the params', async () => {
      const res = await run(app, 'wf-1', {
        key: PROJECT_KEY,
        body: '{"instanceId":"order-42","orderId":42}',
      })
      expect(res.status).toBe(201)
      expect(await res.json()).toEqual({
        runId: expect.any(String),
        instanceId: 'order-42',
        status: 'queued',
      })
      expect(provider.triggered).toEqual([
        {
          params: { instanceId: 'order-42', orderId: 42 },
          account: 'acct-a',
          instanceId: 'order-42',
        },
      ])
    })

    it('answers 409 for an id already in use, and records no second run', async () => {
      const body = '{"instanceId":"order-42"}'
      await run(app, 'wf-1', { key: PROJECT_KEY, body })
      const again = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      expect(again.status).toBe(409)
      expect(await again.json()).toEqual({
        error: 'An instance with id "order-42" already exists.',
      })
      expect(recordedRuns('wf-1')).toHaveLength(1)
    })

    it('answers 409 when the provider no longer has an id a recorded run holds', async () => {
      const body = '{"instanceId":"order-42"}'
      await run(app, 'wf-1', { key: PROJECT_KEY, body })
      // Past the provider's retention it takes the id again; the run's record is still here.
      provider.instances.clear()
      const again = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      expect(again.status).toBe(409)
      expect(await again.json()).toEqual({
        error: 'An instance with id "order-42" already exists.',
      })
      expect(recordedRuns('wf-1')).toHaveLength(1)
    })

    it('answers 429 with Retry-After when the provider is at a limit, recording nothing', async () => {
      provider.busyFor = 2.2
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })
      provider.busyFor = 0
      expect(res.status).toBe(429)
      expect(res.headers.get('retry-after')).toBe('3')
      expect(await res.json()).toEqual({ error: 'Too many runs are starting. Try again.' })
      expect(recordedRuns('wf-1')).toHaveLength(0)
    })

    it('answers 400 with the provider’s words when it refuses the request itself, recording nothing', async () => {
      provider.refuses = 'That instance id is too long.'
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })
      provider.refuses = ''
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'That instance id is too long.' })
      expect(recordedRuns('wf-1')).toHaveLength(0)
    })

    it('answers 422 for an instanceId that can’t be one, starting nothing', async () => {
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"instanceId":"a.b"}' })
      expect(res.status).toBe(422)
      expect(provider.triggered).toEqual([])
    })

    it('sends the built-in send-event body to the instance, recording nothing', async () => {
      provider.instances.add('order-42')
      const res = await run(app, 'wf-1', {
        key: PROJECT_KEY,
        body: '{"action":"send-event","instanceId":"order-42","type":"sunny","payload":{"hello":1}}',
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true })
      expect(provider.events).toEqual([
        { instanceId: 'order-42', type: 'sunny', payload: { hello: 1 } },
      ])
      expect(provider.triggered).toEqual([])
      expect(recordedRuns('wf-1')).toEqual([])
    })

    it('takes the query form of the send-event request, the body as its payload', async () => {
      provider.instances.add('order-42')
      const res = await run(app, 'wf-1?action=send-event&instanceId=order-42&type=sunny', {
        key: PROJECT_KEY,
        body: '{"temp":24}',
      })
      expect(res.status).toBe(200)
      expect(provider.events).toEqual([
        { instanceId: 'order-42', type: 'sunny', payload: { temp: 24 } },
      ])
    })

    it.each([
      [
        'an unknown instance',
        '{"action":"send-event","instanceId":"nope","type":"sunny"}',
        404,
        'Instance not found',
      ],
      ['no type', '{"action":"send-event","instanceId":"order-42"}', 400, 'type is required'],
      ['no instanceId', '{"action":"send-event","type":"sunny"}', 400, 'instanceId is required'],
      [
        'a type a wait can’t have',
        '{"action":"send-event","instanceId":"order-42","type":"a.b"}',
        400,
        'type must be up to 100 letters, digits, - or _',
      ],
    ])('answers %s with %i', async (_, body, status, error) => {
      provider.instances.add('order-42')
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      expect(res.status).toBe(status)
      expect(await res.json()).toEqual({ error })
      expect(provider.events).toEqual([])
    })
  })

  describe('a workflow with a URL of its own (through its handler)', () => {
    const ROUTE = 'https://wf.acme.com/v1/'

    beforeEach(async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z', ROUTE)
    })

    it('passes the request on with a new instance id, and records the run the handler started', async () => {
      provider.workerStarts = true
      provider.reply = {
        status: 200,
        body: '{"started":true}',
        contentType: 'application/json',
        headers: {},
      }
      const res = await run(app, 'wf-1?account=conn-a&source=crm', {
        key: PROJECT_KEY,
        body: '{"a":1}',
      })
      expect(res.status).toBe(200)
      expect(await res.text()).toBe('{"started":true}')
      const [call] = provider.calls
      expect(call).toMatchObject({ url: `${ROUTE}?source=crm`, body: '{"a":1}' })
      expect(call!.instanceId).toMatch(/^[0-9a-f-]{36}$/)
      expect(res.headers.get('X-AwaitStep-Instance-Id')).toBe(call!.instanceId)
      expect(provider.triggered).toEqual([])

      const [recorded] = recordedRuns('wf-1')
      expect(recorded).toMatchObject({
        id: res.headers.get('X-AwaitStep-Run-Id'),
        instanceId: call!.instanceId,
        params: '{"a":1}',
        status: 'queued',
        trigger: 'api',
      })
    })

    it('hands on the body’s instanceId', async () => {
      provider.workerStarts = true
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"instanceId":"order-42"}' })
      expect(provider.calls[0]!.instanceId).toBe('order-42')
      expect(res.headers.get('X-AwaitStep-Instance-Id')).toBe('order-42')
      expect(recordedRuns('wf-1')[0]?.instanceId).toBe('order-42')
    })

    it('records a handler’s refusal as a call with its status, and answers it', async () => {
      provider.reply = {
        status: 403,
        body: '{"message":"no"}',
        contentType: 'application/json',
        headers: {},
      }
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"a":1}' })
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ message: 'no' })
      expect(res.headers.get('X-AwaitStep-Instance-Id')).toBeNull()
      const [recorded] = recordedRuns('wf-1')
      expect(recorded).toMatchObject({
        id: res.headers.get('X-AwaitStep-Run-Id'),
        instanceId: expect.stringMatching(/^call_/),
        status: 'errored',
        responseStatus: 403,
      })
    })

    it('records no second run for an id that already ran', async () => {
      provider.workerStarts = true
      const body = '{"instanceId":"order-42"}'
      await run(app, 'wf-1', { key: PROJECT_KEY, body })
      provider.reply = {
        status: 500,
        body: '{"message":"exists"}',
        contentType: 'application/json',
        headers: {},
      }
      const again = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      expect(again.status).toBe(500)
      const runs = recordedRuns('wf-1')
      expect(runs.filter((r) => r.instanceId === 'order-42')).toHaveLength(1)
      expect(runs.find((r) => r.instanceId.startsWith('call_'))).toMatchObject({
        responseStatus: 500,
      })
    })

    it('gives a send-event body to the handler, recording no run on the waiting instance', async () => {
      provider.instances.add('order-42')
      provider.reply = {
        status: 200,
        body: '{"ok":true}',
        contentType: 'application/json',
        headers: {},
      }
      const body = '{"action":"send-event","instanceId":"order-42","type":"sunny"}'
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      expect(res.status).toBe(200)
      expect(provider.calls[0]).toMatchObject({ body, instanceId: 'order-42' })
      expect(provider.events).toEqual([])
      const runs = recordedRuns('wf-1')
      expect(runs.map((r) => r.instanceId)).toEqual([expect.stringMatching(/^call_/)])
    })

    it('refuses a Content-Type that isn’t a media type, calling nothing', async () => {
      for (const contentType of ['not a type', `text/plain; x=${'y'.repeat(300)}`]) {
        const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}', contentType })
        expect(res.status, contentType).toBe(400)
      }
      expect(provider.calls).toEqual([])
    })

    it('passes a body that isn’t JSON on, as sent', async () => {
      const res = await run(app, 'wf-1', {
        key: PROJECT_KEY,
        body: 'a=1',
        contentType: 'application/x-www-form-urlencoded',
      })
      expect(res.status).toBe(200)
      expect(provider.calls[0]).toMatchObject({
        body: 'a=1',
        contentType: 'application/x-www-form-urlencoded',
      })
    })

    it('records one run when two requests start the same instance at once', async () => {
      provider.workerStarts = true
      provider.holdUntil = 2
      const body = '{"instanceId":"order-42"}'
      const answers = await Promise.all([
        run(app, 'wf-1', { key: PROJECT_KEY, body }),
        run(app, 'wf-1', { key: PROJECT_KEY, body }),
      ])
      const runs = recordedRuns('wf-1')
      expect(runs.filter((r) => r.instanceId === 'order-42')).toHaveLength(1)
      expect(runs.filter((r) => r.instanceId.startsWith('call_'))).toHaveLength(1)
      expect(answers.map((a) => a.headers.get('X-AwaitStep-Instance-Id')).sort()).toEqual([
        null,
        'order-42',
      ])
    })

    it('runs a send-event call again for the same instance', async () => {
      provider.instances.add('order-42')
      const body = '{"action":"send-event","instanceId":"order-42","type":"sunny"}'
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body })
      const again = await runAgainOn(app, res.headers.get('X-AwaitStep-Run-Id')!)
      expect(again.status).toBe(201)
      expect(provider.calls[1]).toMatchObject({ body, instanceId: 'order-42' })
    })

    it('runs a body kept with its own type again with that type, under a new instance', async () => {
      provider.workerStarts = true
      const res = await run(app, 'wf-1', {
        key: PROJECT_KEY,
        body: '{"instanceId":"order-42","n":1}',
        contentType: 'text/plain',
      })
      const again = await runAgainOn(app, res.headers.get('X-AwaitStep-Run-Id')!)
      expect(again.status).toBe(201)
      const second = provider.calls[1]!
      expect(second.contentType).toBe('text/plain')
      expect(second.instanceId).not.toBe('order-42')
      expect(JSON.parse(second.body)).toEqual({ instanceId: second.instanceId, n: 1 })
    })

    it('corrects a route URL an older deploy recorded without its trailing slash', async () => {
      await mockDb.createDeployment({
        id: 'dep-old',
        workflowId: 'wf-1',
        versionId: 'v-1',
        versionNumber: 1,
        connectionId: 'conn-b',
        serviceName: 'svc',
        deployedName: 'awaitstep-wf-1',
        serviceUrl: 'https://wf.acme.com/v1',
        configSnapshot: JSON.stringify({
          routes: [{ pattern: 'wf.acme.com/v1/*', zoneName: 'acme.com' }],
        }),
        status: 'success',
      })
      await run(app, 'wf-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(provider.calls[0]?.url).toBe('https://wf.acme.com/v1/')
    })

    it('runs directly when an older deploy recorded a wildcard route whole', async () => {
      await mockDb.createDeployment({
        id: 'dep-wild',
        workflowId: 'wf-1',
        versionId: 'v-1',
        versionNumber: 1,
        connectionId: 'conn-b',
        serviceName: 'svc',
        deployedName: 'awaitstep-wf-1',
        serviceUrl: 'https://*.acme.com',
        configSnapshot: JSON.stringify({
          routes: [{ pattern: '*.acme.com/*', zoneName: 'acme.com' }],
        }),
        status: 'success',
      })
      const res = await run(app, 'wf-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(201)
      expect(provider.calls).toEqual([])
      expect(provider.triggered).toHaveLength(1)
    })
  })

  describe('a workflow with a Trigger node', () => {
    const ROUTE = 'https://wf.acme.com/v1/'
    const inputs = [
      { name: 'email', type: 'string', format: 'email' },
      { name: 'count', type: 'integer', min: 1, required: false, default: 1 },
    ]

    async function liveWith(trigger: Record<string, unknown>, serviceUrl?: string) {
      await mockDb.createVersion({
        id: 'v-1',
        workflowId: 'wf-1',
        ir: JSON.stringify({ trigger }),
      })
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z', serviceUrl)
    }

    it('checks the params against its inputs, fills defaults and keeps the named instance', async () => {
      await liveWith({ inputs, http: { method: 'POST' } })
      const res = await run(app, 'wf-1', {
        key: PROJECT_KEY,
        body: '{"email":"a@b.co","instanceId":"order-42","extra":true}',
      })
      expect(res.status).toBe(201)
      expect(provider.triggered).toEqual([
        { params: { email: 'a@b.co', count: 1 }, account: 'acct-a', instanceId: 'order-42' },
      ])
      // The run keeps what the caller sent, so Run again sends it the same way.
      expect(recordedRuns('wf-1')[0]?.params).toBe(
        '{"email":"a@b.co","instanceId":"order-42","extra":true}',
      )
    })

    it('refuses params that break its inputs with each field, starting and recording nothing', async () => {
      await liveWith({ inputs, http: { method: 'POST' } })
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"email":"nope","count":0}' })
      expect(res.status).toBe(422)
      const body = (await res.json()) as { error: string; fields: { path: string }[] }
      expect(body.error).toBe('The inputs are not valid')
      expect(body.fields.map((field) => field.path)).toEqual(['email', 'count'])
      expect(provider.triggered).toEqual([])
      expect(recordedRuns('wf-1')).toEqual([])
    })

    it('refuses inputs that defaults take past 100 KB, starting and recording nothing', async () => {
      // Three bytes a character: the limit counts bytes, not characters.
      const note = { name: 'note', type: 'string', required: false, default: '€'.repeat(30_000) }
      await liveWith({ inputs: [...inputs, note], http: { method: 'POST' } })
      const send = (body: Record<string, unknown>) =>
        run(app, 'wf-1', { key: PROJECT_KEY, body: JSON.stringify(body) })
      const email = 'a@b.co'
      expect((await send({ email })).status).toBe(201)

      const list = { name: 'list', type: 'array', required: false }
      await liveWith({ inputs: [...inputs, note, list], http: { method: 'POST' } })
      const res = await send({ email, list: ['x'.repeat(20_000)] })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({
        error:
          'With the Trigger node’s defaults added, the inputs are over 100 KB. Send less or shorten the defaults.',
      })
      expect(provider.triggered).toHaveLength(1)
      expect(recordedRuns('wf-1')).toHaveLength(1)
    })

    it('never blames defaults for params that are too large as sent from the dashboard', async () => {
      await liveWith({ inputs: [{ name: 'note', type: 'string' }], http: { method: 'POST' } })
      const res = await app.request(`/api/workflows/wf-1/trigger?projectId=${TEST_PROJECT_ID}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ connectionId: 'conn-a', params: { note: '€'.repeat(40_000) } }),
      })
      expect(res.status).toBe(422)
      expect(await res.text()).toContain('Trigger params must be under 100 KB')
      expect(provider.triggered).toEqual([])
    })

    it('starts directly, not through its URL, with HTTP off', async () => {
      await liveWith({ inputs, schedules: ['0 9 * * *'] }, ROUTE)
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"email":"a@b.co"}' })
      expect(res.status).toBe(201)
      expect(provider.calls).toEqual([])
      expect(provider.triggered).toEqual([
        { params: { email: 'a@b.co', count: 1 }, account: 'acct-a' },
      ])
    })

    it('calls a GET trigger with GET and its inputs in the query, so its own handler runs', async () => {
      await liveWith({ inputs, http: { method: 'GET' } }, ROUTE)
      provider.workerStarts = true
      await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"email":"a@b.co"}' })
      expect(provider.calls).toMatchObject([
        { url: 'https://wf.acme.com/v1/?email=a%40b.co', method: 'GET', body: 'undefined' },
      ])
      expect(provider.triggered).toEqual([])
    })

    it('refuses a nested object for a GET trigger, calling nothing', async () => {
      await liveWith({ inputs, http: { method: 'GET' } }, ROUTE)
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{"email":{"a":1}}' })
      expect(res.status).toBe(422)
      expect(provider.calls).toEqual([])
    })

    it('refuses a body that isn’t JSON for a GET trigger, calling nothing', async () => {
      await liveWith({ inputs: [], http: { method: 'GET' } }, ROUTE)
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: 'not json' })
      expect(res.status).toBe(400)
      expect(provider.calls).toEqual([])
    })
  })

  describe('which account', () => {
    it('uses the account of the newest live deploy when none is named', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      await deployed('wf-1', 'conn-b', '2026-11-02T00:00:00.000Z')
      expect((await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })).status).toBe(201)
      expect(provider.triggered.map((t) => t.account)).toEqual(['acct-b'])
    })

    it('skips a newer deploy that failed or was taken down', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      await deployed('wf-1', 'conn-b', '2026-11-02T00:00:00.000Z', undefined, 'failed')
      await deployed('wf-1', 'conn-b', '2026-11-03T00:00:00.000Z', undefined, 'taken_down')
      expect((await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })).status).toBe(201)
      expect(provider.triggered.map((t) => t.account)).toEqual(['acct-a'])
    })

    it('uses the named account with ?account=', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      await deployed('wf-1', 'conn-b', '2026-11-02T00:00:00.000Z')
      const res = await run(app, 'wf-1?account=conn-a', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(201)
      expect(provider.triggered.map((t) => t.account)).toEqual(['acct-a'])
      expect(recordedRuns('wf-1')[0]?.connectionId).toBe('conn-a')
    })

    it('answers 404 for a named account it isn’t live on, and records nothing', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      const res = await run(app, 'wf-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { error: string }).error).toBe(
        'This workflow isn’t deployed to that account',
      )
      expect(provider.triggered).toEqual([])
      expect(recordedRuns('wf-1')).toEqual([])
    })

    it('never runs on an account taken from the project, named or not', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      await deployed('wf-1', 'conn-b', '2026-11-02T00:00:00.000Z')
      dropFromProject('conn-b')
      const named = await run(app, 'wf-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(named.status).toBe(409)
      expect(((await named.json()) as { error: string }).error).toContain(
        'isn’t one of the project’s any more',
      )
      expect(provider.triggered).toEqual([])
      expect(recordedRuns('wf-1')).toEqual([])
      // None named: the newest deploy on an account the project still uses, not the newest of all.
      expect((await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })).status).toBe(201)
      expect(provider.triggered.map((t) => t.account)).toEqual(['acct-a'])
      dropFromProject('conn-a')
      expect((await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })).status).toBe(404)
      expect(provider.triggered).toHaveLength(1)
    })

    it('answers 404 when the workflow isn’t live anywhere', async () => {
      const res = await run(app, 'wf-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(404)
      expect(((await res.json()) as { error: string }).error).toBe(
        'This workflow isn’t live on any of its project’s accounts',
      )
    })
  })

  describe('a function', () => {
    beforeEach(async () => {
      await deployed('fn-1', 'conn-a', '2026-11-01T00:00:00.000Z', 'https://fn.acme.workers.dev')
    })

    it('answers with the function’s own status, type and body, and the run in a header', async () => {
      provider.reply = { status: 201, body: 'created', contentType: 'text/plain', headers: {} }
      const res = await run(app, 'fn-1', {
        key: PROJECT_KEY,
        body: 'address=x',
        contentType: 'application/x-www-form-urlencoded',
      })
      expect(res.status).toBe(201)
      expect(res.headers.get('content-type')).toBe('text/plain')
      expect(await res.text()).toBe('created')
      const runId = res.headers.get('X-AwaitStep-Run-Id')
      expect(runId).toBeTruthy()
      // The body went on as sent, with its type.
      expect(provider.calls).toEqual([
        {
          url: 'https://fn.acme.workers.dev',
          body: 'address=x',
          contentType: 'application/x-www-form-urlencoded',
        },
      ])
      const data = recordedRuns('fn-1')
      expect(data).toHaveLength(1)
      expect(data[0]).toMatchObject({
        id: runId,
        connectionId: 'conn-a',
        trigger: 'api',
        status: 'complete',
        responseStatus: 201,
        output: 'created',
      })
    })

    describe('with a Trigger node', () => {
      async function triggered(trigger: Record<string, unknown>) {
        await mockDb.createVersion({
          id: 'v-1',
          workflowId: 'fn-1',
          ir: JSON.stringify({ trigger }),
        })
      }

      it('calls a GET trigger with GET and the body’s values in the query', async () => {
        await triggered({ inputs: [{ name: 'limit', type: 'integer' }], http: { method: 'GET' } })
        const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{"limit":5}' })
        expect(res.status).toBe(200)
        expect(provider.calls).toMatchObject([
          { url: 'https://fn.acme.workers.dev/?limit=5', method: 'GET' },
        ])
      })

      it('refuses a nested value for a GET trigger with 422, as a workflow does', async () => {
        await triggered({ inputs: [{ name: 'limit', type: 'integer' }], http: { method: 'GET' } })
        const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{"limit":{"a":1}}' })
        expect(res.status).toBe(422)
        expect(provider.calls).toEqual([])
      })

      it('calls a PUT trigger with PUT and the body as sent', async () => {
        await triggered({ inputs: [], http: { method: 'PUT' } })
        await run(app, 'fn-1', { key: PROJECT_KEY, body: '{"a":1}' })
        expect(provider.calls).toMatchObject([{ method: 'PUT', body: '{"a":1}' }])
      })

      it('refuses to call one with HTTP off, calling and recording nothing', async () => {
        await triggered({ inputs: [], schedules: ['0 9 * * *'] })
        const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
        expect(res.status).toBe(409)
        expect(((await res.json()) as { error: string }).error).toMatch(/HTTP off/)
        expect(provider.calls).toEqual([])
        expect(recordedRuns('fn-1')).toEqual([])
      })
    })

    it('passes a 500 through, records the run errored and tells the watchers', async () => {
      provider.reply = {
        status: 500,
        body: '{"error":"boom"}',
        contentType: 'application/json',
        headers: {},
      }
      const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(500)
      expect(await res.json()).toEqual({ error: 'boom' })
      const data = recordedRuns('fn-1')
      expect(data[0]).toMatchObject({ status: 'errored', responseStatus: 500, trigger: 'api' })
      expect(sentNotifications().some((n) => n.event === 'run.failed')).toBe(true)
    })

    it('answers 504 with the reason and the run when no answer comes', async () => {
      provider.fail = true
      const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(504)
      const body = (await res.json()) as { error: string; runId: string }
      expect(body.error).toBe('Couldn’t reach the function.')
      expect(res.headers.get('X-AwaitStep-Run-Id')).toBe(body.runId)
      const data = recordedRuns('fn-1')
      expect(data[0]).toMatchObject({ id: body.runId, status: 'errored', responseStatus: null })
      expect(sentNotifications().some((n) => n.event === 'run.failed')).toBe(true)
    })

    it('runs a call again from the dashboard the way it was sent', async () => {
      const res = await run(app, 'fn-1', {
        key: PROJECT_KEY,
        body: 'address=x',
        contentType: 'application/x-www-form-urlencoded',
      })
      const runId = res.headers.get('X-AwaitStep-Run-Id')!
      const again = await app.request(
        `/api/workflows/fn-1/runs/${runId}/run-again?projectId=${TEST_PROJECT_ID}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ connectionId: 'conn-a' }),
        },
      )
      expect(again.status).toBe(200)
      expect(provider.calls[1]).toEqual({
        url: 'https://fn.acme.workers.dev',
        body: 'address=x',
        contentType: 'application/x-www-form-urlencoded',
      })
    })

    it('passes bytes through unchanged, both ways', async () => {
      const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0x01])
      provider.reply = { status: 200, body: png, contentType: 'image/png', headers: {} }
      const res = await app.request('/api/run/fn-1', {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROJECT_KEY}`, 'Content-Type': 'image/png' },
        body: png,
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(png)
    })

    it.each([
      ['relative, into the API', '/api/workflows/wf-1/takedown'],
      ['absolute, elsewhere', 'https://example.com/next'],
    ])('never sends a redirect’s target as Location (%s)', async (_kind, target) => {
      // From the API's own origin a followed redirect would carry the caller's key.
      provider.reply = {
        status: 307,
        body: '',
        contentType: 'text/plain',
        headers: { location: target },
      }
      const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('X-AwaitStep-Function-Location')).toBe(target)
      expect(provider.calls).toHaveLength(1)
    })

    it('serves a function’s answer so it runs nothing on the dashboard’s origin', async () => {
      provider.reply = {
        status: 200,
        body: '<script>alert(1)</script>',
        contentType: 'text/html',
        headers: {},
      }
      const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.headers.get('content-type')).toBe('text/html')
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
      expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    })

    it('answers a 204 with no body', async () => {
      provider.reply = { status: 204, body: null, contentType: 'text/plain', headers: {} }
      const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(204)
      expect(await res.text()).toBe('')
      expect(res.headers.get('X-AwaitStep-Run-Id')).toBeTruthy()
    })

    it('says when the answer was cut at 100 KB', async () => {
      provider.reply = {
        status: 200,
        body: 'x'.repeat(100 * 1024 + 10),
        contentType: 'text/plain',
        headers: {},
      }
      const res = await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(res.headers.get('X-AwaitStep-Body-Truncated')).toBe('true')
      expect((await res.text()).length).toBe(100 * 1024)
    })

    it('calls the named account with ?account=', async () => {
      await deployed('fn-1', 'conn-b', '2026-11-02T00:00:00.000Z', 'https://fn-b.acme.workers.dev')
      const res = await run(app, 'fn-1?account=conn-a', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(200)
      expect(provider.calls.map((call) => call.url)).toEqual(['https://fn.acme.workers.dev'])
      // Without it, the newest live deploy's account.
      await run(app, 'fn-1', { key: PROJECT_KEY, body: '{}' })
      expect(provider.calls.at(-1)?.url).toBe('https://fn-b.acme.workers.dev')
    })

    it('calls a deploy whose URL is a route: the function’s own address there', async () => {
      await deployed('fn-1', 'conn-b', '2026-11-02T00:00:00.000Z', 'https://api.acme.com/v1/')
      const res = await run(app, 'fn-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(200)
      expect(provider.calls.map((c) => c.url)).toEqual(['https://api.acme.com/v1/'])
    })

    it('refuses a deploy whose URL names an IP address, and records nothing', async () => {
      await deployed('fn-1', 'conn-b', '2026-11-02T00:00:00.000Z', 'https://10.0.0.5/')
      const res = await run(app, 'fn-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(400)
      expect(provider.calls).toEqual([])
      expect(recordedRuns('fn-1')).toEqual([])
    })

    it('answers 404 for an account it isn’t live on, and calls nothing', async () => {
      const res = await run(app, 'fn-1?account=conn-b', { key: PROJECT_KEY, body: '{}' })
      expect(res.status).toBe(404)
      expect(provider.calls).toEqual([])
      expect(recordedRuns('fn-1')).toEqual([])
    })
  })

  describe('who may call it', () => {
    beforeEach(async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
    })

    it('refuses a session with 401', async () => {
      const res = await run(app, 'wf-1', { body: '{}' })
      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Use an access key' })
    })

    it('refuses an organization key', async () => {
      const res = await run(app, 'wf-1', { key: ORG_KEY, body: '{}' })
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: string }).error).toBe(
        'An organization-level access key can’t access project resources',
      )
    })

    it('refuses a key without workflows:run', async () => {
      const res = await run(app, 'wf-1', { key: READ_KEY, body: '{}' })
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: string }).error).toBe(
        'Access key lacks permission: workflows:run',
      )
      expect(provider.triggered).toEqual([])
    })

    it('does not find a workflow outside a workspace key’s workspaces', async () => {
      // wf-1 sits in the default workspace; the key reaches ws-other only.
      expect((await mockDb.getWorkflowForUser(TEST_USER_ID, 'wf-1'))?.workflow.workspaceId).toBe(
        TEST_WORKSPACE_ID,
      )
      const res = await run(app, 'wf-1', { key: OTHER_WS_KEY, body: '{}' })
      expect(res.status).toBe(404)
      expect(provider.triggered).toEqual([])
    })
  })

  describe('asking whether a key may run it (GET)', () => {
    const ask = (path: string, key?: string) =>
      app.request(`/api/run/${path}`, {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      })

    it('says what it is, whose, and the account it is live on, starting nothing', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      await deployed('wf-1', 'conn-b', '2026-11-02T00:00:00.000Z')
      // A probe answers where it is live without reading any account's credentials.
      const credentialReads = [
        vi.spyOn(mockDb, 'getConnectionDeployedWith'),
        vi.spyOn(mockDb, 'getTakedownTarget'),
        vi.spyOn(mockDb, 'getProviderConnectionById'),
      ]
      const res = await ask('wf-1', PROJECT_KEY)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        workflowId: 'wf-1',
        kind: 'workflow',
        organizationId: TEST_ORG_ID,
        projectId: TEST_PROJECT_ID,
        key: { id: 'key-project', expiresAt: null, readsRuns: true },
        live: { connectionId: 'conn-b', provider: 'cloudflare' },
      })
      expect(await (await ask('wf-1?account=conn-a', PROJECT_KEY)).json()).toMatchObject({
        live: { connectionId: 'conn-a' },
      })
      expect(provider.triggered).toEqual([])
      expect(recordedRuns('wf-1')).toEqual([])
      for (const read of credentialReads) expect(read).not.toHaveBeenCalled()
    })

    it('says when a key that may run may not read runs', async () => {
      await seedKey('key-run-only', 'ask_run_only_key', 'project', { workflows: ['run'] })
      const res = await ask('wf-1', 'ask_run_only_key')
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ key: { id: 'key-run-only', readsRuns: false } })
    })

    it('does not spend the key owner’s budget for starts', async () => {
      await deployed('wf-1', 'conn-a', '2026-11-01T00:00:00.000Z')
      // More asks than a minute's starts (30).
      for (let i = 0; i < 35; i++) expect((await ask('wf-1', PROJECT_KEY)).status).toBe(200)
      const started = await app.request('/api/run/wf-1', {
        method: 'POST',
        headers: { Authorization: `Bearer ${PROJECT_KEY}`, 'Content-Type': 'application/json' },
        body: '{}',
      })
      expect(started.status).toBe(201)
    })

    it('says a function is one, and that nothing is live when nothing is', async () => {
      expect(await (await ask('fn-1', PROJECT_KEY)).json()).toMatchObject({
        kind: 'script',
        live: null,
      })
    })

    it('refuses whoever the POST refuses', async () => {
      expect((await ask('wf-1')).status).toBe(401)
      expect((await ask('wf-1', ORG_KEY)).status).toBe(403)
      expect((await ask('wf-1', READ_KEY)).status).toBe(403)
      expect((await ask('wf-1', OTHER_WS_KEY)).status).toBe(404)
      expect((await ask('no-such', PROJECT_KEY)).status).toBe(404)
    })
  })
})
