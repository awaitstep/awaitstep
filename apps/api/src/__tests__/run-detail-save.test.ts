import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import { RunGoneError } from '@awaitstep/codegen'
import { syncRunById } from '../lib/run-sync.js'
import {
  endUnconfirmed,
  mockDb,
  resetStore,
  sentNotifications,
  storedRun,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

const THREW = JSON.stringify({ name: 'TypeError', message: 'no such order' })
const STEPS: WorkflowRunDetail['steps'] = [
  { name: 'step-1', kind: 'do', index: 1, status: 'complete', attemptCount: 1 },
  { name: 'work', kind: 'do', index: 1, status: 'errored', attemptCount: 3 },
]
const LONG_AGO = Date.now() - 60 * 60_000

/** A run on an account whose own report said how it ended, at `at`. */
async function seedReported(status: 'complete' | 'errored', at = LONG_AGO) {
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
  await mockDb.recordReportedRun({ ...told(at), type: 'start' })
  await mockDb.recordReportedRun({
    ...told(at),
    type: 'end',
    status,
    ...(status === 'errored' && { error: THREW }),
  })
}

const told = (at: number) => ({
  id: 'run-1',
  organizationId: TEST_ORG_ID,
  workflowId: 'wf-1',
  connectionId: 'conn-1',
  key: 'key',
  versionId: 'v-1',
  versionNumber: 1,
  instanceId: 'inst-1',
  at: new Date(at).toISOString(),
})

function saying(detail: Partial<WorkflowRunDetail>): WorkflowProvider {
  return {
    getRunDetail: async () => ({ instanceId: 'inst-1', status: 'complete', steps: [], ...detail }),
  } as unknown as WorkflowProvider
}

const read = (provider: WorkflowProvider) =>
  syncRunById(mockDb, 'run-1', 'wf-1', TEST_ORG_ID, { provider })
const steps = async () => (await mockDb.listRunSteps('run-1', 'wf-1')).steps

describe('a read of a run whose end is only its own report’s', () => {
  beforeEach(() => {
    resetStore()
  })

  it('confirms an end its provider has too, and saves its steps', async () => {
    await seedReported('complete')
    await read(saying({ status: 'complete', steps: STEPS.slice(0, 1) }))
    expect(endUnconfirmed('run-1')).toBe(false)
    expect(await steps()).toHaveLength(1)
    expect(sentNotifications()).toEqual([])
  })

  it('saves what its provider had of it with the confirmation, in one write', async () => {
    await seedReported('complete')
    const writes = [vi.spyOn(mockDb, 'updateRun'), vi.spyOn(mockDb, 'updateRunFromStatus')]
    await read(saying({ status: 'complete', output: { sent: 3 }, endedAt: '2026-11-30T10:00:00Z' }))
    expect(storedRun('run-1')).toMatchObject({
      status: 'complete',
      output: '{"sent":3}',
      updatedAt: '2026-11-30T10:00:00Z',
    })
    for (const write of writes) {
      expect(write).not.toHaveBeenCalled()
      write.mockRestore()
    }
  })

  it('neither confirms nor tells an end the run has moved on from since it was read', async () => {
    await seedReported('errored')
    const provider = {
      getRunDetail: async () => {
        // While this read was out, the run was set going again and reported another end.
        await mockDb.updateRunFromStatus('run-1', 'errored', { status: 'running' })
        await mockDb.recordReportedRun({ ...told(Date.now()), type: 'end', status: 'complete' })
        return { instanceId: 'inst-1', status: 'errored', steps: STEPS }
      },
    } as unknown as WorkflowProvider
    await read(provider)
    expect(storedRun('run-1')!.status).toBe('complete')
    expect(endUnconfirmed('run-1')).toBe(true)
    expect(sentNotifications()).toEqual([])
  })

  it('tells a failure once, however many reads find it, with the step it failed at', async () => {
    await seedReported('errored')
    const provider = saying({ status: 'errored', steps: STEPS })
    await Promise.all([read(provider), read(provider), read(provider)])
    await read(provider)
    expect(sentNotifications()).toHaveLength(1)
    expect(sentNotifications()[0]).toMatchObject({
      event: 'run.failed',
      meta: { workflow: 'My Flow', step: 'work' },
    })
  })

  it('tells a failure in its provider’s words, not its report’s', async () => {
    await seedReported('errored')
    await read(saying({ status: 'errored', error: { name: 'Error', message: 'out of stock' } }))
    expect(storedRun('run-1')!.error).toBe('{"name":"Error","message":"out of stock"}')
    expect(JSON.stringify(sentNotifications())).not.toContain('no such order')
  })

  it.each(['queued', 'running', 'waiting'] as const)(
    'leaves one that ended a moment ago as it said while its provider has it as %s',
    async (status) => {
      await seedReported('errored', Date.now())
      const { updatedAt } = storedRun('run-1')!
      // Nothing it says of a run still going is written onto the end: that would start the moment again.
      await read(saying({ status, output: { part: 1 }, error: { name: 'E', message: 'old' } }))
      expect(storedRun('run-1')).toMatchObject({
        status: 'errored',
        error: THREW,
        output: null,
        updatedAt,
      })
      expect(endUnconfirmed('run-1')).toBe(true)
      expect(sentNotifications()).toEqual([])
    },
  )

  it('leaves it to be confirmed while its provider cannot say', async () => {
    await seedReported('errored')
    await read(saying({ status: 'unknown' }))
    expect(storedRun('run-1')!.status).toBe('errored')
    expect(endUnconfirmed('run-1')).toBe(true)
    expect(sentNotifications()).toEqual([])
  })

  it.each([
    ['running', 'errored', 0],
    ['paused', 'errored', 0],
    ['terminated', 'complete', 0],
    ['complete', 'errored', 0],
    ['errored', 'complete', 1],
  ] as const)('takes its provider’s %s over its own %s', async (says, reported, told) => {
    await seedReported(reported)
    await read(saying({ status: says }))
    expect(storedRun('run-1')!.status).toBe(says)
    expect(endUnconfirmed('run-1')).toBe(false)
    // Only a failure its provider has is told: the run's own was taken back.
    expect(sentNotifications()).toHaveLength(told)
  })

  it('closes one its provider never had as gone, and tells nobody', async () => {
    await seedReported('errored')
    const gone = {
      getRunDetail: async () => {
        throw new RunGoneError('instance')
      },
    } as unknown as WorkflowProvider
    await read(gone)
    expect(storedRun('run-1')).toMatchObject({ status: 'errored' })
    expect(storedRun('run-1')!.error).toContain('RunGone')
    expect(endUnconfirmed('run-1')).toBe(false)
    expect(sentNotifications()).toEqual([])
  })
})

describe('a read that has a run’s end but not its steps', () => {
  beforeEach(() => {
    resetStore()
  })

  const unread = [
    ['could not read them', { stepsUnavailable: true }],
    ['has them from before the end', { stepsBehind: true }],
  ] as const

  it.each(unread)(
    'leaves a reported end unconfirmed and untold when its provider %s',
    async (_, flag) => {
      await seedReported('errored')
      await read(saying({ status: 'errored', steps: [], ...flag }))
      expect(storedRun('run-1')!.status).toBe('errored')
      expect(endUnconfirmed('run-1')).toBe(true)
      expect(sentNotifications()).toEqual([])
      // The read that has them confirms it and tells, with the step it failed at.
      await read(saying({ status: 'errored', steps: STEPS }))
      expect(endUnconfirmed('run-1')).toBe(false)
      expect(await steps()).toHaveLength(2)
      expect(sentNotifications()).toHaveLength(1)
      expect(sentNotifications()[0]).toMatchObject({ meta: { step: 'work' } })
    },
  )

  it.each(unread)(
    'moves a running run to its end, unconfirmed and untold, when its provider %s',
    async (_, flag) => {
      await seedReported('errored')
      await mockDb.updateRunFromStatus('run-1', 'errored', { status: 'running' })
      await read(saying({ status: 'errored', steps: [], ...flag }))
      expect(storedRun('run-1')!.status).toBe('errored')
      expect(endUnconfirmed('run-1')).toBe(true)
      expect(sentNotifications()).toEqual([])
      await read(saying({ status: 'errored', steps: STEPS }))
      expect(endUnconfirmed('run-1')).toBe(false)
      expect(sentNotifications()).toHaveLength(1)
    },
  )

  it('moves a run that is still going as any read does', async () => {
    await seedReported('errored')
    await mockDb.updateRunFromStatus('run-1', 'errored', { status: 'queued' })
    await read(saying({ status: 'running', steps: [], stepsUnavailable: true }))
    expect(storedRun('run-1')!.status).toBe('running')
    expect(endUnconfirmed('run-1')).toBe(false)
  })
})
