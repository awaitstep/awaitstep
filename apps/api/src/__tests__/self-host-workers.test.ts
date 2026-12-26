import { beforeEach, describe, expect, it } from 'vitest'
import {
  GenerateInputError,
  TestSessionRefusal,
  type ProcessGroupWatcher,
  type TestSessionHandle,
  type TestSessionTarget,
  type GeneratedBundle,
} from '@awaitstep/codegen'
import type { Connection } from '@awaitstep/db'
import {
  createTestApp,
  FakeTestSessionRunner,
  mockDb,
  patchTestSession,
  resetStore,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'
import { HOP_SECRET, inMemoryCluster, settle, type FakeWorker } from './fixtures/cluster.js'
import { createIpcClient, type IpcClient } from '../entry/cluster/ipc-client.js'
import {
  createAuthRateLimitStorage,
  createConnectionRefreshProxy,
  createRunnerProxy,
  createSharedLimitsProxy,
  describeRunner,
  fetchWebHopSecret,
} from '../entry/cluster/proxies.js'
import {
  processGroupReporter,
  serveBackgroundCalls,
  watchedLocalDevHost,
} from '../entry/cluster/background.js'
import { SHARED_LIMITS, workerCountFromEnv } from '../entry/serve-config.js'
import { createEmailBudget } from '../lib/email-budget.js'
import { signInLinkGate, SIGN_IN_LINKS_PER_ADDRESS_HOURLY } from '../auth/config.js'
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

/** The fake runner, reporting its sessions' process groups as the Node runner does. */
class ReportingRunner extends FakeTestSessionRunner {
  watcher: ProcessGroupWatcher | null = null

  override async start(bundle: GeneratedBundle, target: TestSessionTarget) {
    const started = await super.start(bundle, target)
    const pid = Number(started.processId)
    if (pid) this.watcher?.started(pid)
    return started
  }

  override async stop(handle: TestSessionHandle) {
    await super.stop(handle)
    const pid = Number(handle.processId)
    if (pid) this.watcher?.stopped(pid)
  }
}

/**
 * The self-host layout in memory: a background worker running `runner`, and
 * request workers whose clients reach it through the supervisor.
 */
function clusterWith(
  runner: ReportingRunner,
  options: {
    delayBackgroundReady?: number
    refreshConnection?: (connection: Connection) => Promise<null>
  } = {},
) {
  const forks: string[] = []
  const clients: IpcClient[] = []
  const cluster = inMemoryCluster({
    onFork: (worker: FakeWorker) => {
      forks.push(`${worker.role} (killed so far: ${cluster.killed.length})`)
      if (worker.role === 'background') {
        runner.watcher = processGroupReporter((message) => worker.port.send(message)).watcher
        serveBackgroundCalls(worker.port, {
          runner,
          localDevHost: noLocalDev,
          ...(options.refreshConnection && { refreshConnection: options.refreshConnection }),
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
  let runner: ReportingRunner

  beforeEach(() => {
    resetStore()
    runner = new ReportingRunner()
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

  it('says which bindings need a test database, as the runner itself does', () => {
    const cluster = clusterWith(runner)
    runner.testDatabases = {
      kinds: ['db'],
      needed: () => [{ name: 'DB', kind: 'db' }],
      problem: () => null,
    }
    runner.runsCalls = false
    const proxy = createRunnerProxy(cluster.clients[0]!, describeRunner(runner))
    expect(proxy.runsCalls).toBe(false)
    expect(proxy.testDatabases?.needed({})).toEqual([{ name: 'DB', kind: 'db' }])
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
    const [first, second] = cluster.clients.map((c) => createSharedLimitsProxy(c, SHARED_LIMITS))
    const takes = []
    for (let i = 0; i < 3; i++) takes.push(await first!.signIn!.take('203.0.113.7'))
    for (let i = 0; i < 3; i++) takes.push(await second!.signIn!.take('203.0.113.7'))
    expect(takes).toEqual([true, true, true, true, true, false])
    expect(await second!.signIn!.take('198.51.100.1')).toBe(true)
  })

  it('counts invitation emails once for every request worker, a whole request at a time', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const [first, second] = cluster.clients.map((c) =>
      createEmailBudget(createSharedLimitsProxy(c, SHARED_LIMITS).inviteEmails),
    )
    expect(await first!.take('user-1', 60)).toBe(true)
    // The second worker's own count is empty; the install's has 40 left.
    expect(await second!.take('user-1', 41)).toBe(false)
    expect(await second!.take('user-1', 40)).toBe(true)
    expect(await first!.take('user-1', 1)).toBe(false)
    expect(await second!.take('user-2', 1)).toBe(true)
  })

  it('counts sign-in links to one inbox once for every request worker, whoever asks', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const gates = cluster.clients.map((c) => {
      const shared = createSharedLimitsProxy(c, SHARED_LIMITS)
      return signInLinkGate(shared.signInAddress, undefined, shared.signInInbox)
    })
    const sent: boolean[] = []
    for (let i = 0; i < SIGN_IN_LINKS_PER_ADDRESS_HOURLY + 2; i++) {
      // A new caller each time, so only the inbox's own count can stop it.
      sent.push(await gates[i % 2]!('ama@example.com', `198.51.100.${i}`))
    }
    expect(sent.filter(Boolean)).toHaveLength(SIGN_IN_LINKS_PER_ADDRESS_HOURLY)
  })

  it('keeps counting in the worker when main cannot be reached, so no limit lapses', async () => {
    const closed = createIpcClient({ send: () => false, onMessage: () => {} })
    const limits = createSharedLimitsProxy(closed, SHARED_LIMITS)
    const takes = []
    for (let i = 0; i < 6; i++) takes.push(await limits.signIn!.take('203.0.113.7'))
    expect(takes).toEqual([true, true, true, true, true, false])
    const auth = createAuthRateLimitStorage(closed)
    const rule = { window: 10, max: 1 }
    expect((await auth.consume('k', rule)).allowed).toBe(true)
    expect((await auth.consume('k', rule)).allowed).toBe(false)
  })

  it.each([0, -1, 1.5, 1_001, '1'])('refuses a shared limit spend of %s', async (cost) => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    await expect(
      cluster.clients[0]!.call('main', 'limit.take', ['inviteEmails', 'user-1', cost]),
    ).rejects.toThrow('Unknown call')
  })

  it.each([0, 1, -5, 2.5, '123'])('never keeps %s as a process group to stop', async (pid) => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    cluster.live('background')[0]!.port.send({ type: 'track', pid } as never)
    await settle()
    cluster.supervisor.shutdown(0)
    await settle()
    expect(cluster.killed).toEqual([])
  })

  it('answers a malformed call with an error and keeps the background worker running', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    const client = cluster.clients[0]!
    await expect(client.call('background', 42 as never, [])).rejects.toThrow('Unknown call')
    await expect(client.call('background', 'runner.isLive', 'not a list' as never)).rejects.toThrow(
      'Unknown call',
    )
    expect(cluster.live('background')).toHaveLength(1)
    await expect(
      client.call('background', 'runner.logs', [{ sessionId: 's' }]),
    ).resolves.toMatchObject({ entries: [] })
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

  it('hands local dev the watcher, so its process is reported from the spawn on', async () => {
    const seen: unknown[] = []
    const watcher: ProcessGroupWatcher = { started: () => {}, stopped: () => {} }
    const host = watchedLocalDevHost(
      {
        start: async (input) => {
          seen.push(input.options.processGroups)
          return { ok: false, reason: 'busy' }
        },
      } as LocalDevHost,
      watcher,
    )
    await host.start({ options: { workflowId: 'wf-1', workflowName: 'One' } } as never)
    expect(seen).toEqual([watcher])
  })

  it('answers a workflow error from a start as the workflow’s to fix (422), not the runner failing', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(1)
    await settle()
    const app = createTestApp({
      testSessionRunner: createRunnerProxy(cluster.clients[0]!, describeRunner(runner)),
    })
    await mockDb.createWorkflow({
      id: 'wf-1',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Test',
    })
    expect((await post(app, '/api/workflows/wf-1/versions', { ir: stepIR })).status).toBe(201)
    runner.failStart = new GenerateInputError('A file escapes the workspace', 'compile', {
      path: 'lib/x.ts',
    })
    const res = await post(app, '/api/workflows/wf-1/test-sessions')
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: 'A file escapes the workspace' })
  })

  it('gives every request worker the same web-hop secret', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const secrets = await Promise.all(cluster.clients.map(fetchWebHopSecret))
    expect(secrets).toEqual([HOP_SECRET, HOP_SECRET])
  })

  it('counts better-auth’s limits once for every request worker', async () => {
    const cluster = clusterWith(runner)
    cluster.supervisor.start(2)
    await settle()
    const [first, second] = cluster.clients.map(createAuthRateLimitStorage)
    const rule = { window: 10, max: 3 }
    const answers = [
      await first!.consume('203.0.113.7/sign-in/email', rule),
      await second!.consume('203.0.113.7/sign-in/email', rule),
      await first!.consume('203.0.113.7/sign-in/email', rule),
      await second!.consume('203.0.113.7/sign-in/email', rule),
    ]
    expect(answers.map((a) => a.allowed)).toEqual([true, true, true, false])
    expect(answers[3]!.retryAfter).toBeGreaterThan(0)
  })

  it('renews a connection’s token in the background worker for every request worker, and only when it is due', async () => {
    const renewed: string[] = []
    const cluster = clusterWith(runner, {
      refreshConnection: async (connection) => {
        renewed.push(connection.id)
        return null
      },
    })
    cluster.supervisor.start(2)
    await settle()
    const due = (connection: Connection) => connection.id !== 'fresh'
    const [first, second] = cluster.clients.map((c) => createConnectionRefreshProxy(c, due))
    await first!({ id: 'conn-1' } as Connection)
    await second!({ id: 'conn-1' } as Connection)
    await second!({ id: 'fresh' } as Connection)
    expect(renewed).toEqual(['conn-1', 'conn-1'])
  })

  it('keeps a running install up when a worker fails to start again, trying with a growing wait', async () => {
    let backgroundStarts = 0
    const cluster = inMemoryCluster({
      onFork: (worker) => {
        if (worker.role === 'background' && ++backgroundStarts === 2) {
          worker.exit(1)
          return
        }
        worker.port.send({ type: 'ready' })
      },
    })
    cluster.supervisor.start(1)
    await settle()
    expect(cluster.startedCount()).toBe(1)

    cluster.live('background')[0]!.exit(null, 'SIGKILL')
    await new Promise((resolve) => setTimeout(resolve, 40))
    await settle()
    expect(cluster.exits).toEqual([])
    expect(backgroundStarts).toBe(3)
    expect(cluster.live('background')).toHaveLength(1)
    expect(cluster.logs).toContain(
      'The background worker failed to start (code 1); trying again in 0s',
    )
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
