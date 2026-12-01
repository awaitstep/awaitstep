import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunSummary } from '../../lib/api-client'
import { UNSETTLED_FOR_MS, UNSETTLED_POLL_MS } from '../../lib/run-stream'
import { runStepsKey } from '../../lib/run-steps-cache'

const api = { getWorkflowRunSteps: vi.fn(), getVersion: vi.fn() }
vi.mock('../../contexts/api-client-context', () => ({ useApi: () => api }))

const { useRunTelemetry } = await import('../use-run-telemetry')

const NONE = { data: [], coalescedInto: {} }
const run = (status: string) =>
  ({ id: 'run-a', versionId: null, status, updatedAt: new Date().toISOString() }) as RunSummary

beforeEach(() => {
  vi.useFakeTimers()
  api.getWorkflowRunSteps.mockReset().mockResolvedValue(NONE)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

async function open(first: RunSummary) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const hook = renderHook(({ shown }) => useRunTelemetry('wf', shown, 'data'), {
    initialProps: { shown: first },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await settle()
  return { ...hook, client }
}

describe('the steps of a run that ends', () => {
  it.each([
    ['are read once more', NONE, 2],
    ['are not, once the stream has sent the last of them', { ...NONE, settled: true }, 1],
  ])('%s', async (_name, held, reads) => {
    const { rerender, client } = await open(run('running'))
    act(() => void client.setQueryData(runStepsKey('wf', 'run-a'), held))
    rerender({ shown: run('complete') })
    await settle(UNSETTLED_POLL_MS * 3)
    expect(api.getWorkflowRunSteps).toHaveBeenCalledTimes(reads)
  })

  it.each([{ behind: true }, { unavailable: true }])(
    'are asked for again while they are not the last (%o), for a while',
    async (flag) => {
      api.getWorkflowRunSteps.mockResolvedValue({ ...NONE, ...flag })
      await open(run('complete'))
      await settle(UNSETTLED_POLL_MS * 2)
      expect(api.getWorkflowRunSteps).toHaveBeenCalledTimes(3)
      await settle(UNSETTLED_FOR_MS)
      const { length } = api.getWorkflowRunSteps.mock.calls
      await settle(UNSETTLED_FOR_MS)
      expect(api.getWorkflowRunSteps).toHaveBeenCalledTimes(length)
    },
  )
})
