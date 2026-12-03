import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import { ProviderUnreadableError, RunGoneError } from '@awaitstep/codegen'
import type * as ProviderResolver from '../lib/provider-resolver.js'
import { readEndedRun, type EndedRun } from '../lib/ended-runs.js'
import {
  endUnconfirmed,
  mockDb,
  resetStore,
  storedRun,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

const provider = vi.hoisted(() => ({ getRunDetail: vi.fn() }))

vi.mock('../lib/provider-resolver.js', async (importOriginal) => ({
  ...(await importOriginal<typeof ProviderResolver>()),
  resolveProvider: () => provider as unknown as WorkflowProvider,
}))

const RUN: EndedRun = {
  runId: 'run-1',
  workflowId: 'wf-1',
  organizationId: TEST_ORG_ID,
  connectionId: 'conn-1',
}

/** A run on an account that reported how it ended. */
async function seedReported(status: 'complete' | 'errored', at = Date.now() - 60 * 60_000) {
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
  const told = {
    id: 'run-1',
    organizationId: TEST_ORG_ID,
    workflowId: 'wf-1',
    connectionId: 'conn-1',
    key: 'key',
    versionId: 'v-1',
    versionNumber: 1,
    instanceId: 'inst-1',
    at: new Date(at).toISOString(),
  }
  await mockDb.recordReportedRun({ ...told, type: 'start' })
  await mockDb.recordReportedRun({ ...told, type: 'end', status })
}

const says = (detail: Partial<WorkflowRunDetail>) =>
  provider.getRunDetail.mockResolvedValue({ instanceId: 'inst-1', steps: [], ...detail })

describe('the queue’s read of a run that reported its end', () => {
  beforeEach(() => {
    resetStore()
    provider.getRunDetail.mockReset()
  })

  it('is done once its provider has the end, with its output saved', async () => {
    await seedReported('complete')
    says({ status: 'complete', output: { sent: 3 } })
    expect(await readEndedRun(mockDb, RUN)).toBe(true)
    expect(storedRun('run-1')).toMatchObject({ status: 'complete', output: '{"sent":3}' })
    expect(endUnconfirmed('run-1')).toBe(false)
  })

  it.each(['queued', 'running', 'waiting', 'unknown'] as const)(
    'is tried again while its provider has it as %s',
    async (status) => {
      await seedReported('complete', Date.now())
      says({ status })
      expect(await readEndedRun(mockDb, RUN)).toBe(false)
      expect(storedRun('run-1')!.status).toBe('complete')
      expect(endUnconfirmed('run-1')).toBe(true)
    },
  )

  it.each([{ stepsUnavailable: true }, { stepsBehind: true }])(
    'is tried again when its provider has the end without its steps (%o)',
    async (flag) => {
      await seedReported('complete')
      says({ status: 'complete', ...flag })
      expect(await readEndedRun(mockDb, RUN)).toBe(false)
      expect(endUnconfirmed('run-1')).toBe(true)
    },
  )

  it.each([
    ['is tried again for a run started just now', Date.now(), false, 'complete'],
    ['is done with one old enough to be known, closed as gone', undefined, true, 'errored'],
  ])('that its provider does not have %s', async (_what, at, done, status) => {
    await seedReported('complete', at)
    provider.getRunDetail.mockRejectedValue(new RunGoneError('instance'))
    expect(await readEndedRun(mockDb, RUN)).toBe(done)
    expect(storedRun('run-1')!.status).toBe(status)
  })

  it('has its account rested when the account can’t be read', async () => {
    await seedReported('complete')
    provider.getRunDetail.mockRejectedValue(new ProviderUnreadableError('rate limited', 120))
    expect(await readEndedRun(mockDb, RUN)).toEqual({ restMs: 120_000 })
    expect(endUnconfirmed('run-1')).toBe(true)
  })

  it('passes on any other failure of the read, to be tried again', async () => {
    await seedReported('complete')
    provider.getRunDetail.mockRejectedValue(new Error('socket hang up'))
    await expect(readEndedRun(mockDb, RUN)).rejects.toThrow('socket hang up')
  })

  it.each([
    ['whose account is gone', () => mockDb.deleteConnection('conn-1'), RUN],
    ['that is not that organization’s', async () => {}, { ...RUN, organizationId: 'org-other' }],
  ])('is done with a run %s, nothing read', async (_what, before, run) => {
    await seedReported('complete')
    await before()
    expect(await readEndedRun(mockDb, run)).toBe(true)
    expect(provider.getRunDetail).not.toHaveBeenCalled()
  })
})
