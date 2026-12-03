import { beforeEach, describe, expect, it, vi } from 'vitest'
import { presetPermissions } from '@awaitstep/ir'
import { runView } from '../lib/run-view-read.js'
import { hashApiKey } from '../lib/api-key-hash.js'
import {
  createTestApp,
  mockDb,
  resetStore,
  setWorkflowKind,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

const KEY = 'ask_run-page-key'
const IR = JSON.stringify({ nodes: [{ id: 'n1', type: 'step' }], edges: [] })
let app: ReturnType<typeof createTestApp>
let versionId: string

const at = (path = '') => `/api/workflows/wf-1/page/runs/run-1${path}?projectId=${TEST_PROJECT_ID}`

beforeEach(async () => {
  resetStore()
  vi.restoreAllMocks()
  app = createTestApp()
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'Flow',
  })
  versionId = (
    await mockDb.createVersion({ id: 'v-1', workflowId: 'wf-1', ir: IR, createdBy: TEST_USER_ID })
  ).id
  await mockDb.createConnection({
    id: 'conn-1',
    organizationId: TEST_ORG_ID,
    createdBy: TEST_USER_ID,
    provider: 'cloudflare',
    name: 'Production',
    credentials: JSON.stringify({ accountId: 'acct-12345678', apiToken: 'secret-token' }),
  })
  await mockDb.createRun({
    id: 'run-1',
    workflowId: 'wf-1',
    versionId,
    versionNumber: 1,
    connectionId: 'conn-1',
    instanceId: 'inst-1',
    deployedName: 'Flow',
    status: 'running',
    params: '{"lead":7}',
  })
  await mockDb.upsertRunSteps('run-1', [
    {
      id: 'step-1',
      stepName: 'Fetch',
      kind: 'do',
      stepIndex: 1,
      status: 'complete',
      attemptCount: 1,
      output: '{"big":"value"}',
      outputTruncated: false,
      attempts: '[]',
      error: null,
      startedAt: '2026-12-01T00:00:00.000Z',
      endedAt: '2026-12-01T00:00:01.000Z',
      nodeId: 'n1',
    },
  ])
})

describe('a run’s page', () => {
  it('opens on the run, its account, its steps and its graph in one answer', async () => {
    const res = await app.request(at())
    expect(res.status).toBe(200)
    const page = await res.json()
    expect(page).toEqual({
      run: {
        id: 'run-1',
        instanceId: 'inst-1',
        status: 'running',
        output: null,
        error: null,
        versionNumber: 1,
        trigger: null,
        hasParams: true,
        connectionId: 'conn-1',
        durationMs: null,
        isCall: false,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        account: { name: 'Production', suffix: '5678' },
      },
      steps: {
        data: [
          {
            id: 'step-1',
            nodeId: 'n1',
            stepName: 'Fetch',
            kind: 'do',
            stepIndex: 1,
            status: 'complete',
            attemptCount: 1,
            error: null,
            startedAt: '2026-12-01T00:00:00.000Z',
            endedAt: '2026-12-01T00:00:01.000Z',
          },
        ],
      },
      graph: { ir: IR, nodes: { nodes: [], custom: [] } },
    })
    // Never the account's credentials, nor a step's output.
    expect(JSON.stringify(page)).not.toMatch(/secret-token|acct-1234|big/)
  })

  it('names an account the project no longer uses without its account id, and none of another organization', async () => {
    const found = (await mockDb.getRunPage('run-1', 'wf-1', TEST_ORG_ID, TEST_PROJECT_ID))!
    const read = vi.spyOn(mockDb, 'getRunPage')
    read.mockResolvedValue({ ...found, account: { ...found.account!, credentials: null } })
    expect((await (await app.request(at())).json()).run.account).toEqual({
      name: 'Production',
      suffix: null,
    })
    read.mockResolvedValue({ ...found, account: null })
    expect((await (await app.request(at())).json()).run.account).toBeNull()
  })

  it('shows a call as one: its answer, and neither steps nor a graph', async () => {
    setWorkflowKind('wf-1', 'script')
    const graph = vi.spyOn(mockDb, 'getItemRunGraph')
    const steps = vi.spyOn(mockDb, 'listRunSteps')
    const page = await (await app.request(at())).json()
    expect(page).toEqual({ run: expect.objectContaining({ isCall: true, responseStatus: null }) })
    expect(graph).not.toHaveBeenCalled()
    expect(steps).not.toHaveBeenCalled()
  })

  it('reads again only what moves, the record and its steps in one read', async () => {
    const reads = {
      both: vi.spyOn(mockDb, 'getRunStateWithSteps'),
      record: vi.spyOn(mockDb, 'getRunState'),
      steps: vi.spyOn(mockDb, 'listRunSteps'),
      whole: vi.spyOn(mockDb, 'getRunPage'),
      graph: vi.spyOn(mockDb, 'getItemRunGraph'),
    }
    const found = await mockDb.getRunStateWithSteps('run-1', 'wf-1')
    for (const read of Object.values(reads)) read.mockClear()
    reads.both.mockResolvedValue(found)
    const res = await app.request(at('/state'))
    expect(reads.both).toHaveBeenCalledTimes(1)
    for (const other of [reads.record, reads.steps, reads.whole, reads.graph]) {
      expect(other).not.toHaveBeenCalled()
    }
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      record: { status: 'running', output: null, error: null, updatedAt: expect.any(String) },
      steps: { data: [expect.objectContaining({ stepName: 'Fetch' })] },
    })
  })

  it('gives a stream the record and the stored steps in one read, and nothing for another workflow', async () => {
    const both = vi.spyOn(mockDb, 'getRunStateWithSteps')
    const view = await runView(mockDb, 'run-1', 'wf-1')
    expect(both).toHaveBeenCalledTimes(1)
    expect(view).toMatchObject({
      record: { status: 'running' },
      steps: { data: [{ id: 'step-1', stepName: 'Fetch' }] },
    })
    expect(JSON.stringify(view)).not.toContain('big')
    expect(await runView(mockDb, 'run-1', 'wf-other')).toBeNull()
  })

  it.each(['', '/state'])(
    'says the steps it holds are behind until the end its run reported is confirmed (%s)',
    async (path) => {
      const now = new Date().toISOString()
      await mockDb.recordReportedRun({
        id: 'run-other',
        organizationId: TEST_ORG_ID,
        workflowId: 'wf-1',
        connectionId: 'conn-1',
        key: 'key',
        versionId,
        versionNumber: 1,
        instanceId: 'inst-1',
        at: now,
        type: 'end',
        status: 'complete',
      })
      const reported = await (await app.request(at(path))).json()
      expect(reported.steps).toMatchObject({ behind: true, data: [{ stepName: 'Fetch' }] })
      await mockDb.confirmRunEnd('run-1', 'complete')
      const confirmed = await (await app.request(at(path))).json()
      expect(confirmed.steps).not.toHaveProperty('behind')
    },
  )

  it('reads a step’s output and the payload when they are opened', async () => {
    const { steps } = await (await app.request(at())).json()
    const step = await app.request(at(`/steps/${steps.data[0].id}`))
    expect(await step.json()).toMatchObject({ output: { big: 'value' }, outputTruncated: false })
    expect(await (await app.request(at('/payload'))).json()).toEqual({ params: { lead: 7 } })
  })

  it.each(['', '/state', '/payload', '/steps/nope'])(
    'finds nothing at %s for a run that is not the workflow’s',
    async (path) => {
      const res = await app.request(
        `/api/workflows/wf-1/page/runs/run-nope${path}?projectId=${TEST_PROJECT_ID}`,
      )
      expect(res.status).toBe(404)
    },
  )

  it.each(['', '/state', '/payload', '/steps/s'])(
    'is not an API key’s to read (%s)',
    async (path) => {
      await mockDb.createApiKey({
        id: 'key-1',
        level: 'project',
        organizationId: TEST_ORG_ID,
        projectIds: [TEST_PROJECT_ID],
        createdBy: TEST_USER_ID,
        name: 'key',
        keyHash: await hashApiKey(KEY),
        keyPrefix: KEY.slice(0, 8),
        scopes: '["read"]',
        permissions: JSON.stringify(presetPermissions('project', 'full')),
        expiresAt: null,
      })
      const res = await app.request(at(path), { headers: { Authorization: `Bearer ${KEY}` } })
      expect([401, 403]).toContain(res.status)
    },
  )
})
