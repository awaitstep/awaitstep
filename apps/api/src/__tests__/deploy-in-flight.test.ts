import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeployRunOptions } from '@awaitstep/codegen'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { DEPLOY_IN_FLIGHT } from '../routes/deploy.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

// One deploy of a workflow at a time: a second deploy refused with 409 while
// the first is in flight, on both routes, before any work or stream starts.

vi.setConfig({ testTimeout: 20_000 })

/** The provider as the tests drive it: it "installs" until released. */
const provider = vi.hoisted(() => ({
  holdBeforeUpload: false,
  releaseInstall: null as null | (() => void),
}))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProviderResolver>()
  return {
    ...actual,
    resolveProvider: (...args: Parameters<typeof actual.resolveProvider>) => {
      const adapter = actual.resolveProvider(...args)
      return new Proxy(adapter, {
        get(target, property, receiver) {
          if (property === 'verifyCredentials') return () => Promise.resolve({ valid: true })
          if (property === 'deploy') {
            return async (_bundle: unknown, _config: unknown, run?: DeployRunOptions) => {
              run?.onProgress?.({ stage: 'INITIALIZING', message: 'Preparing', progress: 5 })
              await new Promise<boolean>((resolve) => {
                provider.releaseInstall = () => resolve(true)
                if (!provider.holdBeforeUpload) resolve(true)
              })
              run?.beforeUpload?.()
              return { success: true, deploymentId: 'awaitstep-wf-1' }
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

const url = (path: string, workflowId = 'wf-1') =>
  `/api/workflows/${workflowId}${path}?projectId=${TEST_PROJECT_ID}`
const post = (app: ReturnType<typeof createTestApp>, path: string, body: unknown) =>
  app.request(url(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

interface SseEvent {
  event: string
  data: Record<string, unknown>
}

/** Reads a deploy stream event by event. */
function sseReader(res: Response) {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const queued: SseEvent[] = []
  async function next(): Promise<SseEvent | null> {
    while (queued.length === 0) {
      const at = buffer.indexOf('\n\n')
      if (at >= 0) {
        const block = buffer.slice(0, at)
        buffer = buffer.slice(at + 2)
        const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message'
        const data = /^data: (.*)$/m.exec(block)?.[1]
        if (data) queued.push({ event, data: JSON.parse(data) as Record<string, unknown> })
        continue
      }
      const { value, done } = await reader.read()
      if (done) return null
      buffer += decoder.decode(value, { stream: true })
    }
    return queued.shift()!
  }
  async function rest(): Promise<SseEvent[]> {
    const all: SseEvent[] = []
    for (let e = await next(); e; e = await next()) all.push(e)
    return all
  }
  return { next, rest }
}

describe('refusing a second deploy while one is running', () => {
  let app: ReturnType<typeof createTestApp>

  beforeEach(async () => {
    resetStore()
    Object.assign(provider, { holdBeforeUpload: false, releaseInstall: null })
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

  it('answers 409 on /deploy, naming the running deploy; the first still settles as success', async () => {
    provider.holdBeforeUpload = true
    const first = sseReader(await post(app, '/deploy-stream', { connectionId: 'conn-1' }))
    const started = await first.next()
    expect(started?.event).toBe('started')
    const runningId = started!.data['deploymentId'] as string

    const second = await post(app, '/deploy', { connectionId: 'conn-1' })
    expect(second.status).toBe(409)
    expect(await second.json()).toEqual({ error: DEPLOY_IN_FLIGHT, deploymentId: runningId })

    provider.releaseInstall?.()
    // The first deploys to the end; the refusal never touched it.
    const rest = await first.rest()
    expect(rest.at(-1)?.data).toMatchObject({ success: true })
  })

  it('answers 409 on /deploy-stream before any stream opens', async () => {
    provider.holdBeforeUpload = true
    const first = sseReader(await post(app, '/deploy-stream', { connectionId: 'conn-1' }))
    const started = await first.next()
    expect(started?.event).toBe('started')
    const runningId = started!.data['deploymentId'] as string

    const second = await post(app, '/deploy-stream', { connectionId: 'conn-1' })
    expect(second.status).toBe(409)
    // A JSON answer, not an opened stream.
    expect(await second.json()).toEqual({ error: DEPLOY_IN_FLIGHT, deploymentId: runningId })

    provider.releaseInstall?.()
    await first.rest()
  })
})
