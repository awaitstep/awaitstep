import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import { RunGoneError } from '@awaitstep/codegen'
import type { DatabaseAdapter } from '@awaitstep/db'
import { presetPermissions } from '@awaitstep/ir'
import { hashApiKey } from '../lib/api-key-hash.js'
import { ACCESS_LOST, READ_FAILED, STREAM_TICK_MS } from '../lib/run-stream.js'
import { ACCESS_CHECK_MS } from '../lib/stream-guard.js'
import { STREAM_PLACE_MS, STREAMS_PER_USER } from '../lib/stream-places.js'
import { syncActiveRuns } from '../lib/run-checks.js'
import { STEP_OUTPUT_LIMIT, syncRunById } from '../lib/run-sync.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  sentNotifications,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
  storedRun,
} from './helpers.js'
import { FakeSocket } from './fixtures/fake-socket.js'

const MANIFEST = {
  irHash: 'x',
  steps: [
    { nodeId: 'step-1', stepName: 'step-1', kind: 'do', varName: 'Hello' },
    { nodeId: 'step-2', coalescedInto: 'step-1', varName: 'Follow' },
    { nodeId: 'loop-1', stepName: 'work', kind: 'do', varName: 'Work' },
  ],
}

async function seedActiveRun() {
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'My Flow',
  })
  await mockDb.createConnection({
    id: 'conn-1',
    organizationId: TEST_ORG_ID,
    provider: 'cloudflare',
    name: 'CF',
    createdBy: TEST_USER_ID,
    credentials: JSON.stringify({ accountId: 'acc', apiToken: 'tok' }),
  })
  await mockDb.createDeployment({
    id: 'dep-1',
    workflowId: 'wf-1',
    versionId: 'v-1',
    versionNumber: 1,
    connectionId: 'conn-1',
    serviceName: 'svc',
    status: 'success',
    configSnapshot: JSON.stringify({ workersSubdomain: 'x', stepManifest: MANIFEST }),
  })
  await mockDb.createRun({
    id: 'run-1',
    workflowId: 'wf-1',
    versionId: 'v-1',
    versionNumber: 1,
    connectionId: 'conn-1',
    instanceId: 'inst-1',
    status: 'running',
  })
}

function goneProvider(what: 'workflow' | 'instance'): WorkflowProvider {
  return {
    getRunDetail: async () => {
      throw new RunGoneError(what)
    },
  } as unknown as WorkflowProvider
}

/** Started long enough ago for the provider to have known it. */
async function aged(runId: string) {
  Object.assign(storedRun(runId)!, { createdAt: '2026-01-01T00:00:00.000Z' })
}

function stubProvider(detail: Partial<WorkflowRunDetail>): WorkflowProvider {
  return {
    getRunDetail: async () =>
      ({
        instanceId: 'inst-1',
        status: 'running',
        steps: [],
        ...detail,
      }) as WorkflowRunDetail,
  } as unknown as WorkflowProvider
}

it('stores a failed run’s steps without waiting for its watchers to be told', async () => {
  resetStore()
  await seedActiveRun()
  let told!: () => void
  vi.spyOn(mockDb, 'notify').mockImplementationOnce(
    () => new Promise((resolve) => (told = () => resolve([]))),
  )
  const step = { name: 'step-1', kind: 'do', index: 0, status: 'errored', attemptCount: 1 }
  const tick = syncActiveRuns(mockDb, {
    provider: stubProvider({ status: 'errored', steps: [step] as WorkflowRunDetail['steps'] }),
  })
  await vi.waitFor(async () => {
    expect((await mockDb.listRunSteps('run-1', 'wf-1')).steps).toHaveLength(1)
    expect(told).toBeDefined()
  })
  told()
  await tick
})

describe('syncActiveRuns', () => {
  beforeEach(() => {
    resetStore()
  })

  it('updates run status and upserts manifest-mapped steps', async () => {
    await seedActiveRun()
    const provider = stubProvider({
      status: 'complete',
      output: { ok: true },
      endedAt: '2026-10-08T00:00:09Z',
      stepCount: 3,
      steps: [
        {
          name: 'step-1',
          kind: 'do',
          index: 1,
          status: 'complete',
          start: '2026-10-08T00:00:00Z',
          end: '2026-10-08T00:00:02Z',
          attemptCount: 1,
        },
        { name: 'work [0]', kind: 'do', index: 1, status: 'complete', attemptCount: 2 },
        { name: 'mystery', kind: 'do', index: 1, status: 'running', attemptCount: 1 },
      ],
    })

    await syncActiveRuns(mockDb, { provider })

    const run = await storedRun('run-1')
    expect(run!.status).toBe('complete')
    expect(run!.output).toBe(JSON.stringify({ ok: true }))

    const { steps } = await mockDb.listRunSteps('run-1', 'wf-1')
    expect(steps).toHaveLength(3)
    const byName = new Map(steps.map((s) => [s.stepName, s]))
    expect(byName.get('step-1')!.nodeId).toBe('step-1')
    // Loop iteration labels map back through the suffix-stripped base label.
    expect(byName.get('work [0]')!.nodeId).toBe('loop-1')
    // Labels the manifest cannot claim keep the step without attribution.
    expect(byName.get('mystery')!.nodeId).toBeNull()
  })

  it('keeps each step’s output and tries, and cuts an output past the limit', async () => {
    await seedActiveRun()
    const attempts = [
      {
        start: '2026-10-08T00:00:00Z',
        end: '2026-10-08T00:00:01Z',
        error: { name: 'Error', message: 'boom' },
      },
      { start: '2026-10-08T00:00:06Z', end: '2026-10-08T00:00:07Z' },
    ]
    const provider = stubProvider({
      steps: [
        {
          name: 'step-1',
          kind: 'do',
          index: 1,
          status: 'complete',
          attemptCount: 2,
          output: { sent: 3 },
          attempts,
        },
        {
          name: 'work [0]',
          kind: 'do',
          index: 1,
          status: 'complete',
          attemptCount: 1,
          output: 'x'.repeat(STEP_OUTPUT_LIMIT + 10),
        },
      ],
    })

    await syncActiveRuns(mockDb, { provider })

    const { steps } = await mockDb.listRunSteps('run-1', 'wf-1')
    // The list stays small: output and tries are read one step at a time.
    expect(steps[0]).not.toHaveProperty('output')
    expect(steps[0]).not.toHaveProperty('attempts')
    const id = (name: string) => steps.find((s) => s.stepName === name)!.id
    expect(await mockDb.getRunStepExtras(id('step-1'), 'run-1', 'wf-1')).toEqual({
      output: JSON.stringify({ sent: 3 }),
      outputTruncated: false,
      attempts: JSON.stringify(attempts),
    })
    const cut = await mockDb.getRunStepExtras(id('work [0]'), 'run-1', 'wf-1')
    expect(cut!.outputTruncated).toBe(true)
    expect(cut!.output).toHaveLength(STEP_OUTPUT_LIMIT)
    expect(cut!.attempts).toBeNull()
  })

  it('converges across ticks instead of duplicating step rows', async () => {
    await seedActiveRun()
    const running = stubProvider({
      steps: [{ name: 'step-1', kind: 'do', index: 1, status: 'running', attemptCount: 1 }],
    })
    const done = stubProvider({
      status: 'complete',
      steps: [{ name: 'step-1', kind: 'do', index: 1, status: 'complete', attemptCount: 2 }],
    })

    await syncActiveRuns(mockDb, { provider: running })
    await syncActiveRuns(mockDb, { provider: done })

    const { steps } = await mockDb.listRunSteps('run-1', 'wf-1')
    expect(steps).toHaveLength(1)
    expect(steps[0]!.status).toBe('complete')
    expect(steps[0]!.attemptCount).toBe(2)
  })

  it('tells the workflow’s watchers when a run moves to errored, folding by the hour', async () => {
    await seedActiveRun()
    await syncActiveRuns(mockDb, {
      provider: stubProvider({
        status: 'errored',
        steps: [
          { name: 'step-1', kind: 'do', index: 1, status: 'complete', attemptCount: 1 },
          { name: 'work [0]', kind: 'do', index: 1, status: 'errored', attemptCount: 3 },
        ],
      }),
    })
    expect(sentNotifications()).toHaveLength(1)
    expect(sentNotifications()[0]).toMatchObject({
      event: 'run.failed',
      kind: 'failure',
      needsAction: true,
      organizationId: TEST_ORG_ID,
      projectId: TEST_PROJECT_ID,
      meta: { workflow: 'My Flow', step: 'work [0]' },
      recipients: { workflowWatchers: { workflowId: 'wf-1' } },
      onRepeat: 'fold',
    })
    expect(sentNotifications()[0]!.groupKey).toMatch(/^run\.failed:wf-1:\d{4}-\d{2}-\d{2}T\d{2}$/)
  })

  it('tells nobody when another sync moved the run first', async () => {
    await seedActiveRun()
    const beaten = vi.spyOn(mockDb, 'updateRunFromStatus').mockResolvedValueOnce(false)
    await syncActiveRuns(mockDb, { provider: stubProvider({ status: 'errored' }) })
    beaten.mockRestore()
    expect(sentNotifications()).toEqual([])
  })

  it('tells nobody of a run a person terminated', async () => {
    await seedActiveRun()
    await syncActiveRuns(mockDb, { provider: stubProvider({ status: 'terminated' }) })
    expect((await storedRun('run-1'))!.status).toBe('terminated')
    expect(sentNotifications()).toEqual([])
  })

  it('looks a run up under the name its deploy gave the workflow, not the worker’s', async () => {
    await seedActiveRun()
    await mockDb.updateWorkflow('wf-1', { name: 'Renamed since' })
    const asked: string[] = []
    const provider = {
      getRunDetail: async (_id: string, config: { options?: Record<string, unknown> }) => {
        asked.push(String(config.options?.['workflowName']))
        return {
          instanceId: 'inst-1',
          status: 'running',
          steps: [],
        } as unknown as WorkflowRunDetail
      },
    } as unknown as WorkflowProvider
    // A row from before the name was recorded: the workflow's own name stands in.
    await syncActiveRuns(mockDb, { provider })
    expect(asked).toEqual(['Renamed since'])

    // Recorded at deploy: that name, whatever the workflow is called now, and never the worker's.
    await mockDb.createDeployment({
      id: 'dep-2',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'awaitstep-wf-1',
      deployedName: 'My-Flow',
      status: 'success',
    })
    await syncActiveRuns(mockDb, { provider })
    expect(asked.at(-1)).toBe('My-Flow')
  })

  it('closes a run the provider no longer has, with the reason, without a failure notice', async () => {
    await seedActiveRun()
    await aged('run-1')
    await syncActiveRuns(mockDb, { provider: goneProvider('workflow') })
    const run = await storedRun('run-1')
    expect(run!.status).toBe('errored')
    expect(JSON.parse(run!.error!)).toEqual({
      name: 'RunGoneError',
      message: 'The workflow is no longer on the account.',
    })
    expect(sentNotifications()).toEqual([])
  })

  it('says a cleared instance may have ended out of sight, not that its workflow went', async () => {
    await seedActiveRun()
    await aged('run-1')
    await syncActiveRuns(mockDb, { provider: goneProvider('instance') })
    expect(JSON.parse((await storedRun('run-1'))!.error!).message).toMatch(
      /has no record of this run/,
    )
  })

  it('leaves a run just started alone: the provider may not know it yet', async () => {
    await seedActiveRun()
    const forward = vi.spyOn(mockDb, 'bringRunChecksForward')
    await syncActiveRuns(mockDb, { provider: goneProvider('workflow') })
    expect((await storedRun('run-1'))!.status).toBe('running')
    // Looked at again as it turns a minute old.
    const aMinuteOld = Date.parse(storedRun('run-1')!.createdAt) + 60_000
    expect(forward).toHaveBeenCalledWith(['run-1'], new Date(aMinuteOld).toISOString())
  })

  it('never rewrites a run that ended, when its records are gone', async () => {
    await seedActiveRun()
    await aged('run-1')
    await mockDb.updateRun('run-1', { status: 'complete' })
    expect(
      await syncRunById(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, {
        provider: goneProvider('instance'),
      }),
    ).toBeNull()
    const run = await storedRun('run-1')
    expect(run!.status).toBe('complete')
    expect(run!.error).toBeNull()
  })

  it('closes a run whose account can’t be reached any more, once it is old enough', async () => {
    await seedActiveRun()
    // Its account was deleted (or isn't its workflow's organization's any more).
    Object.assign(storedRun('run-1')!, { connectionId: 'conn-deleted' })
    const provider = stubProvider({ status: 'complete' })
    const forward = vi.spyOn(mockDb, 'bringRunChecksForward')
    await syncActiveRuns(mockDb, { provider })
    // Just started: left alone, to be looked at as it turns a minute old.
    expect(storedRun('run-1')!.status).toBe('running')
    const aMinuteOld = Date.parse(storedRun('run-1')!.createdAt) + 60_000
    expect(forward).toHaveBeenCalledWith(['run-1'], new Date(aMinuteOld).toISOString())
    await aged('run-1')
    await syncActiveRuns(mockDb, { provider })
    const run = storedRun('run-1')!
    expect(run.status).toBe('errored')
    expect(JSON.parse(run.error!)).toEqual({
      name: 'AccountGone',
      message: 'The account this run used is no longer available.',
    })
    expect(sentNotifications()).toEqual([])
  })

  it('keeps asking about a run on any other failure', async () => {
    await seedActiveRun()
    await aged('run-1')
    const down = {
      getRunDetail: async () => {
        throw new Error('Internal error')
      },
    } as unknown as WorkflowProvider
    await syncActiveRuns(mockDb, { provider: down })
    expect((await storedRun('run-1'))!.status).toBe('running')
  })

  it('prefers the name the run was started under to its deploy’s', async () => {
    await seedActiveRun()
    // Started under the old name: trigger records it on the run.
    Object.assign((await storedRun('run-1'))!, { deployedName: 'Old-name' })
    await mockDb.createDeployment({
      id: 'dep-3',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      serviceName: 'awaitstep-wf-1',
      deployedName: 'New-name',
      status: 'success',
    })
    const asked: string[] = []
    const provider = {
      getRunDetail: async (_id: string, config: { options?: Record<string, unknown> }) => {
        asked.push(String(config.options?.['workflowName']))
        return {
          instanceId: 'inst-1',
          status: 'running',
          steps: [],
        } as unknown as WorkflowRunDetail
      },
    } as unknown as WorkflowProvider
    await syncActiveRuns(mockDb, { provider })
    expect(asked).toEqual(['Old-name'])
  })

  it('is a no-op for providers without getRunDetail', async () => {
    await seedActiveRun()
    const provider = {} as WorkflowProvider
    await syncActiveRuns(mockDb, { provider })
    expect((await storedRun('run-1'))!.status).toBe('running')
  })

  it('a failing run detail call does not block other runs', async () => {
    await seedActiveRun()
    await mockDb.createRun({
      id: 'run-2',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'inst-2',
      status: 'running',
    })
    let calls = 0
    const provider = {
      getRunDetail: async (instanceId: string) => {
        calls++
        if (instanceId === 'inst-1') throw new Error('CF unavailable')
        return { instanceId, status: 'complete', steps: [] } as unknown as WorkflowRunDetail
      },
    } as unknown as WorkflowProvider

    await syncActiveRuns(mockDb, { provider })
    expect(calls).toBe(2)
    expect((await storedRun('run-2'))!.status).toBe('complete')
    expect((await storedRun('run-1'))!.status).toBe('running')
  })
})

describe('GET /api/workflows/:workflowId/runs/:runId/steps', () => {
  beforeEach(() => {
    resetStore()
  })

  it('returns synced steps for a run', async () => {
    const app = createTestApp()
    await seedActiveRun()
    await mockDb.upsertRunSteps('run-1', [
      {
        id: 'rs-1',
        nodeId: 'step-1',
        stepName: 'step-1',
        kind: 'do',
        stepIndex: 1,
        status: 'complete',
        attemptCount: 1,
      },
    ])
    const res = await app.request(
      `/api/workflows/wf-1/runs/run-1/steps?projectId=${TEST_PROJECT_ID}`,
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: { stepName: string; nodeId: string | null }[]
      coalescedInto: Record<string, string>
    }
    expect(body.data).toHaveLength(1)
    expect(body.data[0]!.nodeId).toBe('step-1')
    // Members of a merged step link to the leader through the deploy manifest.
    expect(body.coalescedInto).toEqual({ 'step-2': 'step-1' })
  })

  it('reads as empty for a run that is not in the workflow', async () => {
    const app = createTestApp()
    await seedActiveRun()
    await mockDb.createWorkflow({
      id: 'wf-2',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Other',
    })
    const res = await app.request(
      `/api/workflows/wf-2/runs/run-1/steps?projectId=${TEST_PROJECT_ID}`,
    )
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: unknown[] }).data).toEqual([])
  })
})

describe('syncRunById', () => {
  beforeEach(() => {
    resetStore()
  })

  it('reconciles one run on demand and returns the provider detail', async () => {
    await seedActiveRun()
    const provider = stubProvider({
      status: 'complete',
      steps: [{ name: 'step-1', kind: 'do', index: 1, status: 'complete', attemptCount: 1 }],
    })
    const detail = await syncRunById(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, { provider })
    expect(detail?.status).toBe('complete')
    expect((await storedRun('run-1'))!.status).toBe('complete')
    expect((await mockDb.listRunSteps('run-1', 'wf-1')).steps).toHaveLength(1)
  })

  it('returns null for a run outside the workflow', async () => {
    await seedActiveRun()
    const provider = stubProvider({ status: 'complete' })
    expect(await syncRunById(mockDb, 'run-1', 'other-wf', TEST_ORG_ID, { provider })).toBeNull()
    // Nor through another organization's address: its account isn't read.
    expect(await syncRunById(mockDb, 'run-1', 'wf-1', 'org-other', { provider })).toBeNull()
  })
})

describe('GET /api/workflows/:workflowId/runs/:runId/stream', () => {
  beforeEach(() => {
    resetStore()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('streams run and step events, writes through, and closes with done once terminal', async () => {
    const app = createTestApp()
    await seedActiveRun()
    // The route reconciles through the real Cloudflare adapter; stand in for
    // the instance-describe endpoint with a completed instance.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            result: {
              id: 'inst-1',
              status: 'complete',
              step_count: 1,
              steps: [
                {
                  type: 'step',
                  name: 'step-1',
                  success: true,
                  start: '2026-10-17T00:00:00Z',
                  end: '2026-10-17T00:00:01Z',
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    const res = await app.request(
      `/api/workflows/wf-1/runs/run-1/stream?projectId=${TEST_PROJECT_ID}`,
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/event-stream')
    const text = await res.text()
    const order = ['event: run', 'event: step', 'event: done'].map((m) => text.indexOf(m))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(text).toContain('"status":"complete"')
    // Write-through: the tick reconciled the DB, not just the stream.
    expect((await storedRun('run-1'))!.status).toBe('complete')
    expect((await mockDb.listRunSteps('run-1', 'wf-1')).steps).toHaveLength(1)
  })

  it('reports a provider failure as an error event and closes', async () => {
    const app = createTestApp()
    await seedActiveRun()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('upstream unreachable')))
    const res = await app.request(
      `/api/workflows/wf-1/runs/run-1/stream?projectId=${TEST_PROJECT_ID}`,
    )
    const text = await res.text()
    expect(text).toContain('event: error')
    // Said in our words: the error's own may quote what the run returned.
    expect(text).toContain(READ_FAILED)
    expect(text).not.toContain('upstream unreachable')
    expect(text).not.toContain('event: done')
  })

  it('does not quote credentials it cannot read', async () => {
    const found = {
      entry: { run: { connectionId: 'c', instanceId: 'i' } },
      connection: { provider: 'cloudflare', credentials: 'secret-token' },
    }
    const db = { getRunForSyncWithAccount: async () => found } as unknown as DatabaseAdapter
    const error = await syncRunById(db, 'run-1', 'wf-1', 'org-1').catch((caught: Error) => caught)
    expect((error as Error).message).toBe("The connection's credentials could not be read")
  })

  it('404s for a run that is not in the workflow, and opens no socket', async () => {
    const opened: string[] = []
    const app = createTestApp({
      openSocket: (url) => {
        opened.push(url)
        return Promise.reject(new Error('not expected'))
      },
    })
    await seedActiveRun()
    await mockDb.createWorkflow({
      id: 'wf-2',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Other',
    })
    const res = await app.request(
      `/api/workflows/wf-2/runs/run-1/stream?projectId=${TEST_PROJECT_ID}`,
    )
    expect(res.status).toBe(404)
    expect(opened).toEqual([])
  })

  it('watches the run on its account and reads it when the socket says it ended', async () => {
    const socket = new FakeSocket()
    const instance = { status: 'running' }
    const opened: { url: string; headers: Record<string, string> }[] = []
    const app = createTestApp({
      openSocket: (url, init) => {
        opened.push({ url, headers: init.headers })
        // The run's history, then its end, as Cloudflare sends them.
        setTimeout(() => {
          instance.status = 'complete'
          socket.event(1, 'workflow_running')
          socket.event(2, 'workflow_completed')
        }, 0)
        return Promise.resolve(socket)
      },
    })
    await seedActiveRun()
    const describeInstance = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ success: true, result: { id: 'inst-1', status: instance.status } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    )
    vi.stubGlobal('fetch', describeInstance)

    const res = await app.request(
      `/api/workflows/wf-1/runs/run-1/stream?projectId=${TEST_PROJECT_ID}`,
    )
    const text = await res.text()
    expect(opened).toHaveLength(1)
    expect(opened[0]!.url).toMatch(
      /^wss:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/acc\/workflows\/[^/]+\/instances\/inst-1\/subscribe$/,
    )
    expect(opened[0]!.headers).toEqual({ Authorization: 'Bearer tok' })
    expect(text).toContain('"status":"running"')
    expect(text).toContain('"status":"complete"')
    expect(text).toContain('event: done')
    // The first read and the one the socket asked for; no ticks in between.
    expect(describeInstance).toHaveBeenCalledTimes(2)
    expect(socket.closedWith).toBe(1000)
    expect((await storedRun('run-1'))!.status).toBe('complete')
  })
})

describe('GET /api/workflows/:workflowId/runs/:runId/live', () => {
  const BASE = '/api/workflows/wf-1/runs/run-1'
  const at = (path: string) => `${path}?projectId=${TEST_PROJECT_ID}`
  const STREAM = at(`${BASE}/live`)

  beforeEach(() => resetStore())
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  /** The account's answers about the run. */
  function account(status: string) {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              success: true,
              result: {
                id: 'inst-1',
                status,
                output: { n: 1 },
                steps: [
                  {
                    type: 'step',
                    name: 'step-1',
                    success: true,
                    output: 'kept-off-the-stream',
                    start: '2026-10-17T00:00:00Z',
                    end: '2026-10-17T00:00:01Z',
                  },
                ],
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      ),
    )
  }

  /** A key of the person's own that may read runs. */
  async function keyHeaders() {
    const key = 'ask_run-stream-key'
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
    return { Authorization: `Bearer ${key}` }
  }

  function eventsIn(text: string): [string, Record<string, unknown>][] {
    return [...text.matchAll(/event: (.*)\ndata: (.*)\n/g)].map(([, event, data]) => [
      event!,
      JSON.parse(data!) as Record<string, unknown>,
    ])
  }

  it('sends what the run’s endpoints answer, less what a page has no use for, and no step output', async () => {
    const app = createTestApp()
    await seedActiveRun()
    account('complete')
    const text = await (await app.request(STREAM)).text()
    const events = eventsIn(text)
    expect(events.map(([event]) => event)).toEqual(['steps', 'record', 'done'])

    const run = (await (await app.request(at(BASE))).json()) as Record<string, unknown>
    const { status, output, error, updatedAt } = run
    expect(events[1]![1]).toEqual({ status, output, error, updatedAt })
    expect(status).toBe('complete')
    const listed = (await (await app.request(at(`${BASE}/steps`))).json()) as {
      data: Record<string, unknown>[]
    }
    expect(listed.data).toHaveLength(1)
    expect(events[0]![1]).toEqual({
      ...listed,
      data: listed.data.map(({ runId: _r, createdAt: _c, updatedAt: _u, ...row }) => row),
    })
    expect(text).not.toContain('kept-off-the-stream')
  })

  it('is not for API keys, which follow the plain stream, in places of their own', async () => {
    vi.useFakeTimers()
    const app = createTestApp()
    await seedActiveRun()
    account('running')
    const headers = await keyHeaders()
    for (const method of ['GET', 'HEAD']) {
      expect((await app.request(STREAM, { method, headers })).status).toBe(403)
    }
    expect(fetch).not.toHaveBeenCalled()

    const PLAIN = at(`${BASE}/stream`)
    const open = await Promise.all(
      Array.from({ length: STREAMS_PER_USER }, () => app.request(PLAIN, { headers })),
    )
    expect((await app.request(PLAIN, { headers })).status).toBe(429)
    // The key's creator still opens run pages.
    const page = await app.request(STREAM)
    expect(page.status).toBe(200)
    await Promise.all([...open, page].map((response) => response.body!.cancel()))
    await vi.advanceTimersByTimeAsync(5_000)
  })

  it('opens nothing for a HEAD', async () => {
    const app = createTestApp()
    await seedActiveRun()
    account('running')
    const response = await app.request(STREAM, { method: 'HEAD' })
    expect(response.status).toBe(200)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('answers 404 for a run that is not the workflow’s', async () => {
    const app = createTestApp()
    await seedActiveRun()
    expect((await app.request(STREAM.replace('run-1', 'run-9'))).status).toBe(404)
  })

  it.each(['live', 'stream'])('ends for a viewer who leaves the project: %s', async (which) => {
    vi.useFakeTimers()
    const app = createTestApp()
    await seedActiveRun()
    account('running')
    const response = await app.request(at(`${BASE}/${which}`))
    const body = response.text()
    await vi.advanceTimersByTimeAsync(0)
    vi.spyOn(mockDb, 'getProjectIfMember').mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(ACCESS_CHECK_MS)
    const events = eventsIn(await body)
    expect(events.at(-1)).toEqual(['ended', { message: ACCESS_LOST }])
  })

  it('keeps counting a stream for as long as it is open', async () => {
    vi.useFakeTimers()
    const app = createTestApp()
    await seedActiveRun()
    account('running')
    const open = await Promise.all(
      Array.from({ length: STREAMS_PER_USER }, () => app.request(STREAM)),
    )
    // Read as a page reads them: one that stops reading is let go.
    const readers = open.map((response) => response.body!.getReader())
    for (const reader of readers) {
      void (async () => {
        while (!(await reader.read()).done);
      })()
    }
    await vi.advanceTimersByTimeAsync(STREAM_PLACE_MS * 2)
    expect((await app.request(STREAM)).status).toBe(429)
    await Promise.all(readers.map((reader) => reader.cancel()))
    await vi.advanceTimersByTimeAsync(5_000)
  })

  it.each(['live', 'stream'])('ends when its viewer stops reading: %s', async (which) => {
    vi.useFakeTimers()
    const app = createTestApp()
    await seedActiveRun()
    account('running')
    const open = await app.request(at(`${BASE}/${which}`))
    // Takes what the run sends at first, then nothing more of a run that stays quiet.
    const reader = open.body!.getReader()
    let reading = true
    void (async () => {
      while (reading && !(await reader.read()).done);
    })()
    await vi.advanceTimersByTimeAsync(STREAM_TICK_MS)
    reading = false
    await vi.advanceTimersByTimeAsync(STREAM_PLACE_MS)
    vi.mocked(fetch).mockClear()
    await vi.advanceTimersByTimeAsync(STREAM_PLACE_MS)
    expect(fetch).not.toHaveBeenCalled()
    await reader.cancel()
  })

  it('logs a read that failed without its words', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const app = createTestApp()
    await seedActiveRun()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('sk-planted-secret')))
    await (await app.request(STREAM)).text()
    await syncActiveRuns(mockDb)
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain('TypeError')
    expect(logged).not.toContain('sk-planted-secret')
  })

  it('refuses one person more streams than their share, and gives places back', async () => {
    vi.useFakeTimers()
    const app = createTestApp()
    await seedActiveRun()
    account('running')
    const open = await Promise.all(
      Array.from({ length: STREAMS_PER_USER }, () => app.request(STREAM)),
    )
    expect((await app.request(STREAM)).status).toBe(429)
    // Whichever stream it is, it is one more.
    expect((await app.request(at(`${BASE}/stream`))).status).toBe(429)
    await Promise.all(open.map((response) => response.body!.cancel()))
    await vi.advanceTimersByTimeAsync(5_000)
    const again = await app.request(STREAM)
    expect(again.status).toBe(200)
    await again.body!.cancel()
    await vi.advanceTimersByTimeAsync(5_000)
  })
})

describe('GET /api/workflows/:workflowId/runs/:runId/steps/:stepId', () => {
  beforeEach(() => {
    resetStore()
  })

  async function seedStep(output: string | null, outputTruncated = false) {
    await seedActiveRun()
    await mockDb.upsertRunSteps('run-1', [
      {
        id: 'rs-1',
        nodeId: 'step-1',
        stepName: 'step-1',
        kind: 'do',
        stepIndex: 1,
        status: 'complete',
        attemptCount: 2,
        output,
        outputTruncated,
        attempts: JSON.stringify([
          { start: 'a', end: 'b', error: { name: 'Error', message: 'boom' } },
          { start: 'c' },
        ]),
      },
    ])
  }

  it('returns the step’s parsed output and its tries', async () => {
    const app = createTestApp()
    await seedStep(JSON.stringify({ sent: 3 }))
    const res = await app.request(
      `/api/workflows/wf-1/runs/run-1/steps/rs-1?projectId=${TEST_PROJECT_ID}`,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      output: { sent: 3 },
      outputTruncated: false,
      outputPreview: null,
      attempts: [
        { start: 'a', end: 'b', error: { name: 'Error', message: 'boom' } },
        { start: 'c' },
      ],
    })
  })

  it('sends a cut output as preview text, not as a value', async () => {
    const app = createTestApp()
    await seedStep('{"sent":', true)
    const res = await app.request(
      `/api/workflows/wf-1/runs/run-1/steps/rs-1?projectId=${TEST_PROJECT_ID}`,
    )
    const body = (await res.json()) as Record<string, unknown>
    expect(body.output).toBeNull()
    expect(body.outputTruncated).toBe(true)
    expect(body.outputPreview).toBe('{"sent":')
  })

  it('404s for a step of a run outside the workflow', async () => {
    const app = createTestApp()
    await seedStep('1')
    await mockDb.createWorkflow({
      id: 'wf-2',
      projectId: TEST_PROJECT_ID,
      createdBy: TEST_USER_ID,
      name: 'Other',
    })
    const res = await app.request(
      `/api/workflows/wf-2/runs/run-1/steps/rs-1?projectId=${TEST_PROJECT_ID}`,
    )
    expect(res.status).toBe(404)
  })
})
