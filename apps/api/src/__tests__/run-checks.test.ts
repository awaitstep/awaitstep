import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderUnreadableError, RunGoneError } from '@awaitstep/codegen'
import type { WorkflowProvider, WorkflowRunDetail } from '@awaitstep/codegen'
import {
  IN_FLIGHT_LIMIT,
  runCheckTimes,
  startRunSyncLoop,
  syncActiveRuns,
} from '../lib/run-checks.js'
import { syncRunById } from '../lib/run-sync.js'
import {
  mockDb,
  resetStore,
  storedRun,
  TEST_ORG_ID,
  TEST_PROJECT_ID,
  TEST_USER_ID,
} from './helpers.js'

async function account(id: string, runs: number) {
  await mockDb.createConnection({
    id,
    organizationId: TEST_ORG_ID,
    provider: 'cloudflare',
    name: id,
    createdBy: TEST_USER_ID,
    credentials: JSON.stringify({ accountId: id, apiToken: 'tok' }),
  })
  for (let n = 0; n < runs; n++) {
    await mockDb.createRun({
      id: `${id}-${n}`,
      workflowId: 'wf-1',
      versionId: 'v-1',
      versionNumber: 1,
      connectionId: id,
      instanceId: `${id}-${n}`,
      status: 'running',
      createdAt: '2026-01-01T00:00:00.000Z',
    })
  }
}

const complete = (instanceId: string) =>
  ({ instanceId, status: 'complete', steps: [] }) as unknown as WorkflowRunDetail

function provider(answer: (instanceId: string) => Promise<WorkflowRunDetail>) {
  const read = vi.fn(answer)
  return { read, provider: { getRunDetail: read } as unknown as WorkflowProvider }
}

beforeEach(async () => {
  resetStore()
  vi.restoreAllMocks()
  await mockDb.createWorkflow({
    id: 'wf-1',
    projectId: TEST_PROJECT_ID,
    createdBy: TEST_USER_ID,
    name: 'My Flow',
  })
})
afterEach(() => {
  vi.useRealTimers()
})

it('waits 1, 5, 15 and 60 minutes for a run that reports, then 6 hours', () => {
  const now = Date.UTC(2026, 11, 1)
  const minutes = (iso: string) => (Date.parse(iso) - now) / 60_000
  const times = runCheckTimes(now)
  expect([...times.reported, times.reportedLater].map(minutes)).toEqual([1, 5, 15, 60, 360])
  expect(times.byAge.map((age) => minutes(age.createdAfter))).toEqual([-5, -20, -60])
  expect([...times.byAge.map((age) => age.at), times.older].map(minutes)).toEqual([
    4 / 60,
    0.5,
    2,
    5,
  ])
})

describe('an account that can’t be read', () => {
  it('is left for as long as it says, its runs as they were', async () => {
    await account('acc', 25)
    const postpone = vi.spyOn(mockDb, 'postponeRunChecks')
    const before = Date.now()
    const p = provider(async () => {
      throw new ProviderUnreadableError('429', 60)
    })
    await syncActiveRuns(mockDb, { provider: p.provider })
    expect(p.read.mock.calls.length).toBeLessThanOrEqual(10)
    expect(postpone).toHaveBeenCalledOnce()
    const [connectionId, { unread, failed, until }] = postpone.mock.calls[0]!
    expect(connectionId).toBe('acc')
    expect(new Set([...unread, ...failed]).size).toBe(25)
    expect(failed).toHaveLength(p.read.mock.calls.length)
    expect(Date.parse(until) - before).toBeGreaterThanOrEqual(60_000)
    expect((await storedRun('acc-0'))!.status).toBe('running')
  })

  it('is told by failures in a row, none between them answered', async () => {
    await account('acc', 30)
    const postpone = vi.spyOn(mockDb, 'postponeRunChecks')
    const p = provider(async () => {
      throw new Error('down')
    })
    await syncActiveRuns(mockDb, { provider: p.provider })
    expect(p.read.mock.calls.length).toBeLessThan(30)
    const [, { until, failedUntil }] = postpone.mock.calls[0]!
    // The ones that failed come after the rest: they can't keep them waiting for good.
    expect(Date.parse(failedUntil)).toBeGreaterThan(Date.parse(until))
  })

  it('holds up no other account', async () => {
    await account('down', 8)
    await account('slow', 1)
    await account('fine', 8)
    let answer!: (detail: WorkflowRunDetail) => void
    const p = provider(async (id) => {
      if (id.startsWith('down')) throw new ProviderUnreadableError('401', 300)
      if (id.startsWith('slow')) return new Promise((resolve) => (answer = resolve))
      return complete(id)
    })
    const tick = syncActiveRuns(mockDb, { provider: p.provider })
    await vi.waitFor(async () => expect((await storedRun('fine-7'))!.status).toBe('complete'))
    answer(complete('slow-0'))
    await tick
    expect((await storedRun('slow-0'))!.status).toBe('complete')
  })

  it('is not what a few failing runs among answered ones are', async () => {
    await account('acc', 40)
    const postpone = vi.spyOn(mockDb, 'postponeRunChecks')
    const p = provider(async (id) => {
      if (Number(id.split('-')[1]) % 4 === 0) throw new Error('that one')
      return complete(id)
    })
    await syncActiveRuns(mockDb, { provider: p.provider })
    expect(p.read).toHaveBeenCalledTimes(40)
    expect(postpone).not.toHaveBeenCalled()
  })

  it('is not what gone runs are: each is closed', async () => {
    await account('acc', 12)
    const postpone = vi.spyOn(mockDb, 'postponeRunChecks')
    const p = provider(async () => {
      throw new RunGoneError('instance')
    })
    await syncActiveRuns(mockDb, { provider: p.provider })
    expect(postpone).not.toHaveBeenCalled()
    expect((await storedRun('acc-11'))!.status).toBe('errored')
  })

  it('is left alone when one open run finds out', async () => {
    await account('acc', 1)
    const postpone = vi.spyOn(mockDb, 'postponeRunChecks')
    const p = provider(async () => {
      throw new ProviderUnreadableError('403', 300)
    })
    await expect(
      syncRunById(mockDb, 'acc-0', 'wf-1', TEST_ORG_ID, { provider: p.provider }),
    ).rejects.toThrow(ProviderUnreadableError)
    expect(postpone).toHaveBeenCalledWith('acc', expect.objectContaining({ unread: [] }))
  })
})

it('looks again within five minutes at a run whose read failed', async () => {
  await account('acc', 2)
  const forward = vi.spyOn(mockDb, 'bringRunChecksForward')
  const before = Date.now()
  await syncActiveRuns(mockDb, {
    provider: provider(async (id) => {
      if (id === 'acc-0') throw new Error('502')
      return complete(id)
    }).provider,
  })
  expect(forward).toHaveBeenCalledOnce()
  const [ids, at] = forward.mock.calls[0]!
  expect(ids).toEqual(['acc-0'])
  expect(Math.round((Date.parse(at) - before) / 60_000)).toBe(5)
})

it('still reads the others when closing a run nothing can reach fails', async () => {
  await account('acc', 1)
  await account('gone', 1)
  const due = await mockDb.claimDueRuns(runCheckTimes(Date.now()), 10, [])
  vi.spyOn(mockDb, 'claimDueRuns').mockResolvedValue(
    due.map((d) => (d.connection?.id === 'gone' ? { ...d, connection: null } : d)),
  )
  const move = mockDb.updateRunFromStatus
  vi.spyOn(mockDb, 'updateRunFromStatus').mockImplementation(async (id, ...rest) => {
    if (id === 'gone-0') throw new Error('db')
    return move.call(mockDb, id, ...rest)
  })
  await syncActiveRuns(mockDb, { provider: provider(async (id) => complete(id)).provider })
  expect(storedRun('acc-0')?.status).toBe('complete')
})

it('reads no more than ten of an account’s runs at once', async () => {
  await account('acc', 45)
  let open = 0
  let most = 0
  const p = provider(async (id) => {
    most = Math.max(most, ++open)
    await new Promise((resolve) => setTimeout(resolve, 1))
    open--
    return complete(id)
  })
  await syncActiveRuns(mockDb, { provider: p.provider })
  expect(p.read).toHaveBeenCalledTimes(45)
  expect(most).toBe(10)
})

it('goes on with every other account while one is slow, and reads none of its runs twice', async () => {
  vi.useFakeTimers()
  await account('slow', 1)
  await account('quick', 1)
  let answer!: (detail: WorkflowRunDetail) => void
  const p = provider((id) =>
    id.startsWith('slow')
      ? new Promise<WorkflowRunDetail>((resolve) => (answer = resolve))
      : Promise.resolve({ ...complete(id), status: 'running' } as WorkflowRunDetail),
  )
  const stop = startRunSyncLoop(mockDb, 1_000, { provider: p.provider })
  await vi.advanceTimersByTimeAsync(3_000)
  const reads = () => p.read.mock.calls.filter(([id]) => id === 'slow-0')
  expect(reads().length).toBe(1)
  expect(p.read.mock.calls.length).toBe(4)
  answer({ ...complete('slow-0'), status: 'running' } as WorkflowRunDetail)
  await vi.advanceTimersByTimeAsync(1_000)
  expect(reads().length).toBe(2)
  stop()
})

it('takes an account’s runs again after reading them failed outright', async () => {
  vi.useFakeTimers()
  await account('acc', 1)
  const claim = vi.spyOn(mockDb, 'claimDueRuns')
  const forward = vi.spyOn(mockDb, 'bringRunChecksForward').mockRejectedValue(new Error('db'))
  const down = provider(async () => {
    throw new Error('Internal error')
  })
  const stop = startRunSyncLoop(mockDb, 1_000, { provider: down.provider })
  await vi.advanceTimersByTimeAsync(2_000)
  expect(forward).toHaveBeenCalledTimes(2)
  expect(claim.mock.calls[1]![3]).toEqual([])
  stop()
})

it('takes no more while as many runs as it may read at once are being read', async () => {
  vi.useFakeTimers()
  await account('slow', IN_FLIGHT_LIMIT)
  await account('quick', 5)
  const p = provider((id) =>
    id.startsWith('slow') ? new Promise<never>(() => {}) : Promise.resolve(complete(id)),
  )
  const claim = vi.spyOn(mockDb, 'claimDueRuns')
  const stop = startRunSyncLoop(mockDb, 1_000, { provider: p.provider, limit: IN_FLIGHT_LIMIT })
  await vi.advanceTimersByTimeAsync(1_000)
  const quick = () => p.read.mock.calls.filter(([id]) => id.startsWith('quick')).length
  expect(quick()).toBe(5)
  for (let n = 0; n < 5; n++) Object.assign(storedRun(`quick-${n}`)!, { status: 'running' })
  await vi.advanceTimersByTimeAsync(3_000)
  expect(claim).toHaveBeenCalledTimes(1)
  expect(quick()).toBe(5)
  stop()
})

it('never overlaps its own ticks, and outlives one that failed', async () => {
  vi.useFakeTimers()
  let finish!: (runs: never[]) => void
  const claim = vi
    .spyOn(mockDb, 'claimDueRuns')
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    .mockRejectedValueOnce(new Error('db'))
    .mockResolvedValue([])
  const stop = startRunSyncLoop(mockDb, 1_000)
  await vi.advanceTimersByTimeAsync(3_000)
  expect(claim).toHaveBeenCalledTimes(1)
  finish([])
  await vi.advanceTimersByTimeAsync(2_000)
  expect(claim).toHaveBeenCalledTimes(3)
  stop()
})

describe('what is written of a run that hasn’t moved', () => {
  it('is nothing', async () => {
    await account('acc', 1)
    const update = vi.spyOn(mockDb, 'updateRun')
    const answer = { ...complete('acc-0'), status: 'running', output: { n: 1 } }
    const p = provider(async () => answer as WorkflowRunDetail)
    await syncActiveRuns(mockDb, { provider: p.provider })
    expect(update).toHaveBeenCalledOnce()
    await syncActiveRuns(mockDb, { provider: p.provider })
    expect(update).toHaveBeenCalledOnce()
  })
})
