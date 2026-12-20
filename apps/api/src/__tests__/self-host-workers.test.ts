import { beforeEach, describe, expect, it } from 'vitest'
import { TestSessionRefusal, type TestSessionRunner } from '@awaitstep/codegen'
import {
  createTestApp,
  FakeTestSessionRunner,
  mockDb,
  patchTestSession,
  resetStore,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'
import { inMemoryCluster, settle, type FakeWorker } from './fixtures/cluster.js'
import { createIpcClient, type IpcClient } from '../entry/cluster/ipc-client.js'
import {
  createRunnerProxy,
  createSharedLimitsProxy,
  describeRunner,
} from '../entry/cluster/proxies.js'
import {
  serveBackgroundCalls,
  trackingLocalDevHost,
  trackingRunner,
} from '../entry/cluster/background.js'
import { workerCountFromEnv } from '../entry/serve-config.js'
import type { LocalDevHost } from '../lib/local-dev-host.js'
import { graphHash } from '../lib/graph-hash.js'
import { sessionManifest } from '../lib/test-session-manifest.js'

const stepIR = {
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

const SESSION_GROUP = 4242

const noLocalDev = {} as LocalDevHost

function url(path: string) {
  return `${path}${path.includes('?') ? '&' : '?'}projectId=${TEST_PROJECT_ID}`
}

type App = ReturnType<typeof createTestApp>

function post(app: App, path: string, body?: unknown) {
  return app.request(url(path), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  })
}

/**
 * The self-host layout in memory: a background worker running `runner`, and
 * request workers whose clients reach it through the supervisor.
 */
function clusterWith(runner: TestSessionRunner, options: { delayBackgroundReady?: number } = {}) {
  const forks: string[] = []
  const clients: IpcClient[] = []
  const cluster = inMemoryCluster({
    onFork: (worker: FakeWorker) => {
      forks.push(`${worker.role} (killed so far: ${cluster.killed.length})`)
      if (worker.role === 'background') {
        serveBackgroundCalls(worker.port, {
          runner: trackingRunner(runner, (message) => worker.port.send(message)),
          localDevHost: noLocalDev,
        })
        const ready = () => worker.alive && worker.port.send({ type: 'ready' })
        if (options.delayBackgroundReady) setTimeout(ready, options.delayBackgroundReady)
        else ready()
      } else {
        clients.push(createIpcClient(worker.port))
        worker.port.send({ type: 'ready' })
      }
    },
  })
  return { ...cluster, forks, clients }
}

async function startSession(app: App) {
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Test',
  })
  expect((await post(app, '/api/workflows/wf-1/versions', { ir: stepIR })).status).toBe(201)
  const res = await post(app, '/api/workflows/wf-1/test-sessions')
  expect(res.status).toBe(201)
  const { session } = (await res.json()) as { session: { id: string } }
  const version = await mockDb.createVersion({
    id: 'v-under-test',
    workflowId: 'wf-1',
    ir: JSON.stringify(stepIR),
  })
  patchTestSession(session.id, {
    versionId: version.id,
    files: JSON.stringify(sessionManifest([], graphHash(version.ir))),
  })
  return session
}

describe('self-host workers', () => {
  let runner: FakeTestSessionRunner

  beforeEach(() => {
    resetStore()
    runner = new FakeTestSessionRunner()
    runner.startResult = () => ({ processId: String(SESSION_GROUP), port: 8800 })
  })

  it('serves one test session from either request worker: started on one, run and stopped on the other', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const [first, second] = cluster.clients.map((client) =>
      createTestApp({
        testSessionRunner: createRunnerProxy(client, describeRunner(new FakeTestSessionRunner())),
      }),
    ) as [App, App]

    const session = await startSession(first)
    expect(runner.started).toEqual([session.id])
    expect(cluster.supervisor.runningGroups()).toEqual([SESSION_GROUP])

    const triggered = await post(second, `/api/test-sessions/${session.id}/trigger`, {
      payload: { hello: 'world' },
    })
    expect(triggered.status).toBe(200)
    expect(runner.triggers).toEqual([{ sessionId: session.id, payload: { hello: 'world' } }])

    const stopped = await second.request(url(`/api/test-sessions/${session.id}`), {
      method: 'DELETE',
    })
    expect(stopped.status).toBe(200)
    expect(runner.stopped).toEqual([session.id])
    expect(cluster.supervisor.runningGroups()).toEqual([])
  })

  it('carries a runner refusal back with its status and wait', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    runner.failStart = new TestSessionRefusal('Every session slot is taken', 429, {
      retryAfterSeconds: 30,
    })
    const proxy = createRunnerProxy(cluster.clients[0]!, describeRunner(runner))
    const refused = await proxy
      .start({ files: [] } as never, { sessionId: 's-1' } as never)
      .catch((err: unknown) => err)
    expect(refused).toBeInstanceOf(TestSessionRefusal)
    expect(refused).toMatchObject({
      message: 'Every session slot is taken',
      status: 429,
      retryAfterSeconds: 30,
    })
  })

  it('stops the dead background worker’s sessions before a new one starts, and fails its unanswered calls as retryable', async () => {
    runner.trigger = () => new Promise(() => {})
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    const proxy = createRunnerProxy(cluster.clients[0]!, describeRunner(runner))
    await proxy.start({ files: [] } as never, { sessionId: 's-1' } as never)
    await settle()
    expect(cluster.supervisor.runningGroups()).toEqual([SESSION_GROUP])

    const hanging = proxy.trigger({ sessionId: 's-1' } as never, {}).catch((err: unknown) => err)
    await settle()
    cluster.live('background')[0]!.exit(null, 'SIGKILL')

    const failed = await hanging
    expect(failed).toBeInstanceOf(TestSessionRefusal)
    expect(failed).toMatchObject({ status: 503, retryAfterSeconds: 5 })
    await settle()
    expect(cluster.killed).toEqual([SESSION_GROUP])
    expect(cluster.forks).toEqual([
      'background (killed so far: 0)',
      'http (killed so far: 0)',
      'background (killed so far: 1)',
    ])
    expect(cluster.supervisor.runningGroups()).toEqual([])
  })

  it('starts a crashed request worker again and leaves the sessions alone', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const proxy = createRunnerProxy(cluster.clients[0]!, describeRunner(runner))
    await proxy.start({ files: [] } as never, { sessionId: 's-1' } as never)
    await settle()

    cluster.live('http')[0]!.exit(1)
    await settle()
    expect(cluster.live('http')).toHaveLength(2)
    expect(cluster.live('background')).toHaveLength(1)
    expect(cluster.killed).toEqual([])
    expect(cluster.supervisor.runningGroups()).toEqual([SESSION_GROUP])
  })

  it('holds calls made before the background worker is ready until it is', async () => {
    const cluster = clusterWith(runner, { delayBackgroundReady: 30 })
    cluster.supervisor.start(1)
    await settle()
    const proxy = createRunnerProxy(cluster.clients[0]!, describeRunner(runner))
    const logs = await proxy.logs({ sessionId: 's-1' } as never)
    expect(logs).toEqual({ entries: [], cursor: '0' })
  })

  it('fails the whole start, without starting it again, when a worker ends before it is ready', async () => {
    const cluster = inMemoryCluster({
      onFork: (worker) => {
        if (worker.role === 'http') worker.exit(1)
        else worker.port.send({ type: 'ready' })
      },
    })
    cluster.supervisor.start(2)
    await settle()
    expect(cluster.exits).toEqual([1])
    expect(cluster.workers.filter((w) => w.role === 'http')).toHaveLength(2)
  })

  it('stops every worker and session process on shutdown, starting none again', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const proxy = createRunnerProxy(cluster.clients[0]!, describeRunner(runner))
    await proxy.start({ files: [] } as never, { sessionId: 's-1' } as never)
    await settle()

    cluster.supervisor.shutdown(0)
    await settle()
    expect(cluster.workers.every((w) => !w.alive)).toBe(true)
    expect(cluster.workers).toHaveLength(3)
    expect(cluster.killed).toEqual([SESSION_GROUP])
    expect(cluster.exits).toEqual([0])
  })

  it('counts a shared limit once for every request worker', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const [first, second] = cluster.clients.map(createSharedLimitsProxy)
    const takes = []
    for (let i = 0; i < 3; i++) takes.push(await first!.signIn!.take('203.0.113.7'))
    for (let i = 0; i < 3; i++) takes.push(await second!.signIn!.take('203.0.113.7'))
    expect(takes).toEqual([true, true, true, true, true, false])
    expect(await second!.signIn!.take('198.51.100.1')).toBe(true)
  })

  it('answers only the calls it lists', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    const client = cluster.clients[0]!
    await expect(client.call('background', 'runner.constructor', [])).rejects.toThrow(
      'Unknown call: runner.constructor',
    )
    await expect(client.call('background', 'process.exit', [])).rejects.toThrow('Unknown call')
    await expect(client.call('main', 'limit.take', ['nope', 'k'])).rejects.toThrow('Unknown call')
  })

  it('tracks the local dev process from its start until it stops', async () => {
    const reports: unknown[] = []
    const host = trackingLocalDevHost(
      {
        start: async () => ({
          ok: true,
          session: {
            workflowId: 'wf-1',
            organizationId: 'org-1',
            provider: 'cloudflare',
            mode: 'canvas',
            port: 8787,
            url: 'http://localhost:8787',
            pid: 777,
            startedAt: '2026-12-20T00:00:00.000Z',
            warnings: [],
          },
        }),
        stop: async () => true,
        stopAll: async () => {},
      } as unknown as LocalDevHost,
      (message) => reports.push(message),
    )
    await host.start({} as never)
    await host.stop({ workflowId: 'wf-1', organizationId: 'org-1' })
    await host.stopAll()
    expect(reports).toEqual([
      { type: 'track', pid: 777 },
      { type: 'untrack', pid: 777 },
    ])
  })
})

describe('WORKERS', () => {
  it.each([
    [{}, 16, { count: 2 }],
    [{ WORKERS: '1' }, 16, { count: 1 }],
    [{ WORKERS: ' 4 ' }, 16, { count: 4 }],
    [{ WORKERS: '' }, 16, { count: 2 }],
    [{ WORKERS: '8' }, 4, { count: 4, cappedFrom: 8 }],
    [{}, 1, { count: 1, cappedFrom: 2 }],
  ])('%j on %i CPUs starts %j', (env, cpus, expected) => {
    expect(workerCountFromEnv(env, cpus)).toEqual(expected)
  })

  it.each(['0', 'abc', '-1', '2.5'])('refuses WORKERS=%s', (value) => {
    expect(() => workerCountFromEnv({ WORKERS: value }, 16)).toThrow(
      `WORKERS must be a whole number from 1 up (got "${value}")`,
    )
  })
})
