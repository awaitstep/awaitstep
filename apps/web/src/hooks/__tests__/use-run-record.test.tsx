import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_POLL_MS, RUN_SAFETY_MS } from '../../lib/run-stream'

const api = {
  projectUrl: (path: string) => path,
  getWorkflowRun: vi.fn(),
}
vi.mock('../../contexts/api-client-context', () => ({ useApi: () => api }))
vi.mock('../../lib/run-call', () => ({ isCallRun: () => false }))

const { useRunRecord } = await import('../use-run-record')

/** The streams the hook opened, in order. */
let streams: { url: string; aborted: boolean; write(text: string): void; end(): void }[]

beforeEach(() => {
  vi.useFakeTimers()
  streams = []
  api.getWorkflowRun.mockReset()
  api.getWorkflowRun.mockImplementation(async (_wf: string, id: string) => ({
    id,
    status: 'running',
  }))
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    let body!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => void (body = controller),
    })
    const opened = {
      url,
      aborted: false,
      write: (text: string) => body.enqueue(new TextEncoder().encode(text)),
      end: () => body.close(),
    }
    // Left readable after an abort, so a test can deliver a chunk late.
    init.signal!.addEventListener('abort', () => {
      opened.aborted = true
    })
    streams.push(opened)
    return new Response(stream)
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

async function open(kind: 'workflow' | 'script' = 'workflow') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const hook = renderHook(({ runId }) => useRunRecord('wf', runId, kind), {
    initialProps: { runId: 'run-a' },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await settle()
  await settle()
  return hook
}

describe('useRunRecord', () => {
  it('polls until the stream delivers, then reads only at the safety interval, and polls again once it ends', async () => {
    const { result } = await open()
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(1)
    await settle(RUN_POLL_MS)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)

    streams[0]!.write('event: other\ndata: {}\n\n')
    await settle()
    expect(result.current.streaming).toBe(true)
    await settle(RUN_POLL_MS * 2)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
    streams[0]!.write(': beat\n\n')
    await settle(RUN_SAFETY_MS - RUN_POLL_MS * 2)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(3)

    streams[0]!.end()
    await settle()
    expect(result.current.streaming).toBe(false)
    await settle(RUN_POLL_MS)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(4)
  })

  it('reads the run when the stream says it changed', async () => {
    await open()
    streams[0]!.write('event: step\ndata: {}\n\n')
    await settle(250)
    await settle()
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
  })

  it('is not live for the next run because of the last one’s stream, however late that delivers', async () => {
    const { result, rerender } = await open()
    streams[0]!.write('event: other\ndata: {}\n\n')
    await settle()
    expect(result.current.streaming).toBe(true)

    rerender({ runId: 'run-b' })
    await settle()
    await settle()
    expect(streams.map((s) => [s.url.includes('run-b'), s.aborted])).toEqual([
      [false, true],
      [true, false],
    ])
    expect(result.current.streaming).toBe(false)
    streams[0]!.write('event: other\ndata: {}\n\n')
    await settle()
    expect(result.current.streaming).toBe(false)
  })

  it('opens no stream for a call, and polls it', async () => {
    await open('script')
    expect(streams).toEqual([])
    await settle(RUN_POLL_MS)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
  })

  it('opens no stream for a run that has ended, and does not poll it', async () => {
    api.getWorkflowRun.mockImplementation(async () => ({ id: 'run-a', status: 'complete' }))
    await open()
    await settle(RUN_SAFETY_MS * 2)
    expect(streams).toEqual([])
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(1)
  })
})
