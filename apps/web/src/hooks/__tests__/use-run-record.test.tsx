import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_POLL_MS } from '../../lib/run-stream'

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
  return { ...hook, client }
}

const RECORD = ['workflow-run', 'wf', 'run-a']
const STEPS = ['workflow-run-steps', 'wf', 'run-a']
const record = (status: string, over = {}) => ({
  status,
  output: null,
  error: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})
const steps = (...statuses: string[]) => ({
  data: statuses.map((status, i) => ({ id: `s${i}`, status })),
  coalescedInto: {},
})

/** Sends one event down the newest stream. */
async function send(event: string, data: unknown = {}) {
  streams.at(-1)!.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  await settle()
  await settle()
}

describe('a run page whose stream carries the data', () => {
  it('shows what it sends and asks for nothing while it does', async () => {
    const { result, client } = await open()
    expect(streams[0]!.url).toContain('/runs/run-a/live')
    await send('steps', steps('running'))
    await send('record', record('waiting'))
    expect(result.current).toMatchObject({
      stream: 'data',
      run: { id: 'run-a', status: 'waiting' },
    })
    expect(client.getQueryData(STEPS)).toEqual(steps('running'))
    for (let i = 0; i < 12; i++) {
      await settle(10_000)
      streams[0]!.write(': beat\n\n')
    }
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(1)
  })

  it('polls again once it ends', async () => {
    const { result } = await open()
    await send('record', record('running'))
    streams[0]!.end()
    await settle()
    expect(result.current.stream).toBe('off')
    await settle(RUN_POLL_MS)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
  })

  it.each(['record', 'steps'])(
    'says the run could not be read until its %s moves',
    async (what) => {
      const saved = { id: 'run-a', status: 'running', updatedAt: '2026-12-01T00:00:00.000Z' }
      api.getWorkflowRun.mockImplementation(async () => saved)
      const { result, client } = await open()
      expect(result.current.readFailed).toBe(false)
      await send('error', { message: 'The run can’t be read right now.' })
      streams[0]!.end()
      await settle(RUN_POLL_MS)
      expect(result.current).toMatchObject({ readFailed: true, run: { status: 'running' } })
      if (what === 'steps')
        await act(async () => void client.setQueryData(STEPS, steps('complete')))
      else {
        api.getWorkflowRun.mockImplementation(async () => ({
          ...saved,
          updatedAt: '2026-12-01T00:01:00.000Z',
        }))
        await settle(RUN_POLL_MS)
      }
      await settle(10)
      expect(result.current.readFailed).toBe(false)
    },
  )

  it('drops a read that was under way when newer data came', async () => {
    const { result, client } = await open()
    let answer!: (run: unknown) => void
    api.getWorkflowRun.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    void client.invalidateQueries({ queryKey: RECORD }).catch(() => {})
    await settle()
    await send('record', record('paused'))
    answer({ id: 'run-a', status: 'running' })
    await settle()
    expect(result.current.run!.status).toBe('paused')
  })

  it('holds the end of the run until its last steps are in, then reads nothing more', async () => {
    const { result, client } = await open()
    await send('steps', steps('running'))
    await send('record', record('complete'))
    expect(result.current.run!.status).toBe('running')
    await send('steps', steps('complete'))
    await send('done')
    expect(result.current.run!.status).toBe('complete')
    expect(client.getQueryData(STEPS)).toEqual({ ...steps('complete'), settled: true })
    await settle(60_000)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(1)
    expect(streams).toHaveLength(1)
  })

  it('shows the end even when the stream closes before it says done', async () => {
    const { result } = await open()
    await send('record', record('errored'))
    streams[0]!.end()
    await settle()
    await settle()
    expect(result.current.run!.status).toBe('errored')
  })

  it('does not start an ended run again', async () => {
    const { result, client } = await open()
    await send('record', record('running'))
    const write = streams[0]!
    act(() => void client.setQueryData(RECORD, { id: 'run-a', ...record('terminated') }))
    write.write(`event: record\ndata: ${JSON.stringify(record('running'))}\n\n`)
    await settle()
    expect(result.current.run!.status).toBe('terminated')
  })

  it('keeps the steps shown when a later read of them failed', async () => {
    const { client } = await open()
    await send('steps', steps('running'))
    await send('steps', { ...steps(), notice: 'cannot', unavailable: true })
    expect(client.getQueryData(STEPS)).toEqual({ ...steps('running'), unavailable: true })
  })

  it('reads the run when the stream is over without having sent its end', async () => {
    await open()
    await send('record', record('running'))
    await send('done')
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
  })

  it('reads what is too long to send', async () => {
    const { result } = await open()
    await send('reload', { what: 'record' })
    expect(result.current.stream).toBe('data')
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
  })

  it('leaves the last steps to be read when they were too long to send', async () => {
    const { result, client } = await open()
    await send('steps', steps('running'))
    await send('reload', { what: 'steps' })
    await send('record', record('complete'))
    await send('done')
    expect(result.current.run!.status).toBe('complete')
    expect(client.getQueryData(STEPS)).not.toHaveProperty('settled')
  })

  it('drops an end it was sent once the run is said to go on', async () => {
    const { result } = await open()
    await send('record', record('terminated'))
    await send('record', record('running'))
    streams[0]!.end()
    await settle()
    await settle()
    expect(result.current.run!.status).toBe('running')
  })

  it('lets a read it was told of finish before starting the next', async () => {
    await open()
    const answers: ((run: unknown) => void)[] = []
    api.getWorkflowRun.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    for (let i = 0; i < 4; i++) await send('reload', { what: 'record' })
    expect(answers).toHaveLength(1)
    answers[0]!({ id: 'run-a', status: 'running' })
    await settle()
    await settle()
    expect(answers).toHaveLength(2)
    answers[1]!({ id: 'run-a', status: 'running' })
    await settle()
    await settle()
    expect(answers).toHaveLength(2)
  })

  it.each([
    ['what it was told to read cannot be read', 'reload', { what: 'record' }, true],
    ['it sends what cannot be parsed', 'record', undefined, false],
  ])('goes back to polling when %s', async (_name, event, data, failing) => {
    const { result } = await open()
    await send('steps', steps('running'))
    if (failing) api.getWorkflowRun.mockRejectedValue(new Error('down'))
    streams[0]!.write(`event: ${event}\ndata: ${data ? JSON.stringify(data) : '{'}\n\n`)
    await settle()
    await settle()
    expect(streams[0]!.aborted).toBe(true)
    // As a fetch's body ends once its request is aborted.
    streams[0]!.end()
    await settle()
    await settle()
    expect(result.current.stream).toBe('off')
  })

  it('writes nothing from a run that was left, however late its stream delivers', async () => {
    const { result, rerender, client } = await open()
    await send('record', record('running'))
    const left = streams[0]!
    rerender({ runId: 'run-b' })
    await settle()
    await settle()
    expect(streams.map((s) => [s.url.includes('run-b'), s.aborted])).toEqual([
      [false, true],
      [true, false],
    ])
    expect(result.current.stream).toBe('off')
    left.write(`event: record\ndata: ${JSON.stringify(record('paused'))}\n\n`)
    await settle()
    expect(result.current.stream).toBe('off')
    expect(client.getQueryData(RECORD)).toMatchObject({ status: 'running' })
  })
})

describe('a run page without a stream', () => {
  it('polls a call', async () => {
    await open('script')
    expect(streams).toEqual([])
    await settle(RUN_POLL_MS)
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(2)
  })

  it('does not poll a run that has ended', async () => {
    api.getWorkflowRun.mockImplementation(async () => ({ id: 'run-a', status: 'complete' }))
    await open()
    await settle(60_000)
    expect(streams).toEqual([])
    expect(api.getWorkflowRun).toHaveBeenCalledTimes(1)
  })
})
