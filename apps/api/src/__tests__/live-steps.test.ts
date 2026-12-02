import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import type { RunSyncTarget } from '@awaitstep/db'
import { RunGoneError } from '@awaitstep/codegen'
import { isLiveStepId, liveRunSteps, liveStepExtras, STEPS_UNAVAILABLE } from '../lib/live-steps.js'
import { runPageState, runPageSteps, runView } from '../lib/run-view-read.js'
import { syncRunById } from '../lib/run-sync.js'
import {
  mockDb,
  resetStore,
  storedRun,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

const MANIFEST = {
  irHash: 'x',
  steps: [
    { nodeId: 'step-1', stepName: 'step-1', kind: 'do', varName: 'Hello' },
    { nodeId: 'step-2', coalescedInto: 'step-1', varName: 'Follow' },
  ],
}
const KEPT_FOR = 'Step detail is kept for a day.'

async function seedRun() {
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
    configSnapshot: JSON.stringify({ stepManifest: MANIFEST }),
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

const STEPS: WorkflowRunDetail['steps'] = [
  {
    name: 'step-1',
    kind: 'do',
    index: 1,
    status: 'complete',
    start: '2026-11-24T10:00:00Z',
    end: '2026-11-24T10:00:02Z',
    attemptCount: 2,
    output: { ok: true },
    attempts: [{ start: '2026-11-24T10:00:00Z', error: { name: 'E', message: 'first' } }],
  },
  { name: 'nap', kind: 'sleep', index: 1, status: 'waiting', attemptCount: 1 },
]

function live(detail: Partial<WorkflowRunDetail> | Error, liveSteps = true) {
  const getRunDetail = vi.fn(async () => {
    if (detail instanceof Error) throw detail
    return { instanceId: 'inst-1', status: 'running', steps: STEPS, ...detail } as WorkflowRunDetail
  })
  const provider = {
    getRunDetail,
    ...(liveSteps && { liveSteps: { keptFor: KEPT_FOR } }),
  } as unknown as WorkflowProvider
  return { provider, getRunDetail }
}

describe('steps read live from their provider', () => {
  beforeEach(() => resetStore())

  it('lists them mapped to nodes, with no output and nothing stored', async () => {
    await seedRun()
    const { provider, getRunDetail } = live({})
    const steps = await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, provider)
    expect(getRunDetail).toHaveBeenCalledWith(
      'inst-1',
      expect.objectContaining({ provider: 'cloudflare' }),
    )
    expect(steps).toEqual({
      data: [
        {
          id: 'live-0',
          runId: 'run-1',
          nodeId: 'step-1',
          stepName: 'step-1',
          kind: 'do',
          stepIndex: 1,
          status: 'complete',
          attemptCount: 2,
          error: null,
          startedAt: '2026-11-24T10:00:00Z',
          endedAt: '2026-11-24T10:00:02Z',
          createdAt: '2026-11-24T10:00:00Z',
          updatedAt: '2026-11-24T10:00:02Z',
        },
        expect.objectContaining({ id: 'live-1', nodeId: null, stepName: 'nap', status: 'waiting' }),
      ],
      coalescedInto: { 'step-2': 'step-1' },
    })
    expect((await mockDb.listRunSteps('run-1', 'wf-1')).steps).toEqual([])
  })

  it('reads one step’s output and tries by its place', async () => {
    await seedRun()
    const { provider } = live({})
    expect(isLiveStepId('live-0')).toBe(true)
    expect(isLiveStepId('abc')).toBe(false)
    expect(await liveStepExtras(mockDb, 'live-0', 'run-1', 'wf-1', TEST_ORG_ID, provider)).toEqual({
      output: '{"ok":true}',
      outputTruncated: false,
      attempts: JSON.stringify(STEPS[0]!.attempts),
    })
    expect(
      await liveStepExtras(mockDb, 'live-9', 'run-1', 'wf-1', TEST_ORG_ID, provider),
    ).toBeNull()
  })

  it('says how long they are kept once the provider has let go of the run', async () => {
    await seedRun()
    const { provider } = live(new RunGoneError('instance'))
    expect(await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, provider)).toEqual({
      data: [],
      coalescedInto: { 'step-2': 'step-1' },
      notice: KEPT_FOR,
    })
    expect(
      await liveStepExtras(mockDb, 'live-0', 'run-1', 'wf-1', TEST_ORG_ID, provider),
    ).toBeNull()
  })

  it('says so when the provider cannot be read right now', async () => {
    await seedRun()
    const { provider } = live({ steps: [], stepsUnavailable: true })
    expect(await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, provider)).toMatchObject({
      data: [],
      notice: STEPS_UNAVAILABLE,
      // A page keeps the steps it has: this is not "there are none".
      unavailable: true,
    })
    const { provider: gone } = live(new RunGoneError('instance'))
    expect(await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, gone)).not.toHaveProperty(
      'unavailable',
    )
  })

  it('leaves every other run to its stored rows', async () => {
    await seedRun()
    // A provider whose steps are stored; a run of another organisation; no live provider at all.
    expect(
      await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, live({}, false).provider),
    ).toBeNull()
    expect(await liveRunSteps(mockDb, 'run-1', 'wf-1', 'org-other', live({}).provider)).toBeNull()
    expect(await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID)).toBeNull()
  })

  it('moves the run on a sync without storing its steps', async () => {
    await seedRun()
    const { provider } = live({ status: 'complete' })
    await syncRunById(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, { provider })
    expect(storedRun('run-1')!.status).toBe('complete')
    expect((await mockDb.listRunSteps('run-1', 'wf-1')).steps).toEqual([])
  })

  it('shows a page what was just read of it, with no second read, as the list does but trimmed', async () => {
    await seedRun()
    const { provider, getRunDetail } = live({ stepsBehind: true })
    let target: RunSyncTarget | undefined
    const detail = await syncRunById(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, {
      provider,
      onTarget: (found) => (target = found),
    })
    const view = (await runView(mockDb, 'run-1', 'wf-1', target, detail, provider))!
    expect(getRunDetail).toHaveBeenCalledTimes(1)
    const listed = (await liveRunSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, provider))!
    expect(view.steps).toEqual({
      ...listed,
      data: listed.data.map(({ runId: _r, createdAt: _c, updatedAt: _u, ...row }) => row),
    })
    expect(view.steps.behind).toBe(true)
    expect(JSON.stringify(view)).not.toContain('"ok":true')
  })

  it('leaves a page its record and the steps it shows when the provider fails', async () => {
    await seedRun()
    const { provider } = live(new Error('503 from the provider'))
    const unread = { data: [], coalescedInto: {}, notice: STEPS_UNAVAILABLE, unavailable: true }
    expect(await runPageSteps(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, provider)).toEqual(unread)
    expect(await runPageState(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, provider)).toMatchObject({
      record: { status: 'running' },
      steps: unread,
    })
  })

  it('asks no provider for the steps of a call, which has none', async () => {
    await seedRun()
    await mockDb.createRun({
      id: 'run-call',
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: 'conn-1',
      instanceId: 'call_abc',
      status: 'running',
      trigger: 'api',
    })
    const { provider, getRunDetail } = live({})
    expect(await liveRunSteps(mockDb, 'run-call', 'wf-1', TEST_ORG_ID, provider)).toBeNull()
    expect(await runPageSteps(mockDb, 'run-call', 'wf-1', TEST_ORG_ID, provider)).toMatchObject({
      data: [],
    })
    expect(getRunDetail).not.toHaveBeenCalled()
  })

  it('shows a page that the steps are no longer kept', async () => {
    await seedRun()
    const { provider } = live(new RunGoneError('instance'))
    let target: RunSyncTarget | undefined
    const detail = await syncRunById(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, {
      provider,
      onTarget: (found) => (target = found),
    })
    expect(detail).toBeNull()
    const view = (await runView(mockDb, 'run-1', 'wf-1', target, detail, provider))!
    expect(view.steps).toMatchObject({ data: [], notice: KEPT_FOR })
  })
})
