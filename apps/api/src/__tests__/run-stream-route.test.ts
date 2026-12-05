import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { signReportToken } from '../lib/run-report-token.js'
import { STREAMS_PER_USER } from '../lib/stream-places.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  seedRunSteps,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  seedReportKey,
} from './helpers.js'

// A run's stream reads the database and asks the run's tracker, through the provider's flushRun, to deliver.

const provider = vi.hoisted(() => ({
  flushes: [] as unknown[],
  /** Runs asked for as a provider whose own runtime holds the trackers is asked. */
  ownFlushes: [] as unknown[],
  /** Whether the provider is one such. */
  tracks: false,
  otherCalls: [] as string[],
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (provider.tracks) {
            // Such a provider has no Worker of the workflow's to call.
            if (property === 'tracksRuns') return true
            if (property === 'flushRun') return undefined
            if (property === 'flushOwnRun') {
              return async (run: unknown) => {
                provider.ownFlushes.push(run)
                return true
              }
            }
          }
          if (property === 'flushRun') {
            return async (request: unknown) => {
              provider.flushes.push(request)
              return true
            }
          }
          if (['hasInstance', 'controlRun', 'trigger', 'callFunction'].includes(String(property))) {
            return async () => void provider.otherCalls.push(String(property))
          }
          const value = Reflect.get(target, property, receiver)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})

const reports = { url: 'https://app.example.com/api/run-reports', secret: 'app-secret' }
const at = (action: 'live' | 'stream', run = 'run-1', workflow = 'wf-1') =>
  `/api/workflows/${workflow}/runs/${run}/${action}?projectId=${TEST_PROJECT_ID}`

/** The events of a stream that ends by itself. */
function eventsOf(text: string): string[] {
  return [...text.matchAll(/^event: (.+)$/gm)].map((match) => match[1]!)
}

describe('a run’s stream', () => {
  let app: ReturnType<typeof createTestApp>

  const seedRun = (connectionId: string, status = 'complete') =>
    mockDb.createRun({
      id: 'run-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId,
      instanceId: 'inst-1',
      status,
    })

  // A stream's nudge is not waited for: let one still on its way land before the next test starts.
  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
  })

  beforeEach(async () => {
    resetStore()
    provider.flushes = []
    provider.ownFlushes = []
    provider.tracks = false
    provider.otherCalls = []
    app = createTestApp({ runReports: reports, runInBackground: () => {} })
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Flow',
    })
    await mockDb.createConnection({
      id: 'conn-1',
      organizationId: TEST_ORG_ID,
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Production',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'secret-token' }),
    })
    await mockDb.createDeployment({
      id: 'dep-1',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'awaitstep-wf-1',
      serviceUrl: 'https://awaitstep-wf-1.acme.workers.dev',
      deployedName: 'Flow',
      status: 'success',
    })
    seedReportKey('wf-1', 'conn-1', 'key-1')
  })

  it('streams the stored steps and record, and reads nothing from the provider', async () => {
    await seedRun('conn-1')
    seedRunSteps('run-1', [{ stepName: 'Fetch', output: '{"big":"value"}' }])
    const read = vi.spyOn(mockDb, 'getRunStateWithSteps')
    const res = await app.request(at('live'))
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(eventsOf(text)).toEqual(['steps', 'record', 'done'])
    expect(text).toContain('Fetch')
    expect(text).not.toContain('big')
    expect(read).toHaveBeenCalledWith('run-1', 'wf-1', undefined)
    expect(provider.otherCalls).toEqual([])
  })

  it('signals what moved, for the stream that sends no data', async () => {
    await seedRun('conn-1')
    seedRunSteps('run-1', [{ stepName: 'Fetch' }])
    const res = await app.request(at('stream'))
    expect(eventsOf(await res.text())).toEqual(['run', 'step', 'done'])
  })

  it('asks the run’s tracker to deliver, with a signed call and no credentials', async () => {
    await seedRun('conn-1')
    await (await app.request(at('live'))).text()
    await vi.waitFor(() => expect(provider.flushes).toHaveLength(1))
    const [request] = provider.flushes as [Record<string, unknown>]
    expect(request).toEqual({
      url: 'https://awaitstep-wf-1.acme.workers.dev',
      instanceId: 'inst-1',
      token: await signReportToken(reports.secret, {
        organizationId: TEST_ORG_ID,
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        versionId: 'v-1',
        versionNumber: 1,
        key: 'key-1',
      }),
    })
    expect(JSON.stringify(provider.flushes)).not.toMatch(/secret-token|apiToken|credentials/)
  })

  it('asks a provider that tracks its runs itself for the run, where there is no Worker to call', async () => {
    provider.tracks = true
    await seedRun('conn-1')
    await (await app.request(at('live'))).text()
    await vi.waitFor(() => expect(provider.ownFlushes).toHaveLength(1))
    expect(provider.ownFlushes[0]).toEqual({
      organizationId: TEST_ORG_ID,
      workflowId: 'wf-1',
      instanceId: 'inst-1',
    })
    expect(provider.flushes).toEqual([])
  })

  it('does not ask a tracker of an account that is another organization’s', async () => {
    await mockDb.createConnection({
      id: 'conn-other',
      organizationId: 'org-other',
      createdBy: TEST_USER_ID,
      provider: 'cloudflare',
      name: 'Elsewhere',
      credentials: JSON.stringify({ accountId: 'acct', apiToken: 'token' }),
    })
    await seedRun('conn-other')
    const res = await app.request(at('live'))
    expect(eventsOf(await res.text())).toEqual(['steps', 'record', 'done'])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(provider.flushes).toEqual([])
  })

  it.each([
    ['a run that is not there', 'run-none', 'wf-1'],
    ['a run of another workflow', 'run-1', 'wf-2'],
  ])('answers 404 for %s', async (_what, run, workflow) => {
    await mockDb.createWorkflow({
      id: 'wf-2',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Another',
    })
    await seedRun('conn-1')
    for (const action of ['live', 'stream'] as const) {
      expect((await app.request(at(action, run, workflow))).status).toBe(404)
    }
    expect(provider.flushes).toEqual([])
  })

  it('answers a HEAD with 200 and opens nothing', async () => {
    await seedRun('conn-1', 'running')
    const read = vi.spyOn(mockDb, 'getRunStateWithSteps')
    const res = await app.request(at('live'), { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(read).not.toHaveBeenCalled()
    expect(provider.flushes).toEqual([])
  })

  it('answers 429 once the person has as many open as one may', async () => {
    await seedRun('conn-1', 'running')
    const open = []
    for (let i = 0; i < STREAMS_PER_USER; i++) {
      const res = await app.request(at('stream'))
      expect(res.status).toBe(200)
      open.push(res)
    }
    const over = await app.request(at('stream'))
    expect(over.status).toBe(429)
    // One closed, its place is free for another.
    await open[0]!.body!.cancel()
    await vi.waitFor(async () => {
      const again = await app.request(at('stream'))
      expect(again.status).toBe(200)
      open.push(again)
    })
    await Promise.all(open.map((res) => res.body!.cancel().catch(() => {})))
  })
})
