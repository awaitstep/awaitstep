import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runPageKey, type HeldRunPage } from '../../lib/run-page-cache'
import { useRunTelemetry } from '../use-run-telemetry'

afterEach(cleanup)

const NONE = { data: [], coalescedInto: {} }
const page = (status: string, steps: HeldRunPage['steps'] = NONE) =>
  ({ run: { id: 'run-a', status, updatedAt: '2026-12-01T00:00:00.000Z' }, steps }) as HeldRunPage

describe('the steps of a run that ends', () => {
  it.each([
    ['are read once more', NONE, 1],
    ['are not, once the stream has sent the last of them', { ...NONE, settled: true as const }, 0],
  ])('%s', (_name, held, reads) => {
    const client = new QueryClient()
    const read = vi.spyOn(client, 'invalidateQueries')
    const { rerender } = renderHook(({ shown }) => useRunTelemetry('wf', shown), {
      initialProps: { shown: page('running') },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
    expect(read).not.toHaveBeenCalled()
    client.setQueryData(runPageKey('wf', 'run-a'), page('complete', held))
    rerender({ shown: page('complete', held) })
    expect(read).toHaveBeenCalledTimes(reads)
  })
})
