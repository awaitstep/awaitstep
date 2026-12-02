import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RUN_POLL_MS, UNSETTLED_FOR_MS, UNSETTLED_POLL_MS } from '../../lib/run-stream'
import type { HeldRunPage } from '../../lib/run-page-cache'

const api = {
  projectUrl: (path: string) => path,
  getRunPage: vi.fn(),
  getRunPageState: vi.fn(),
}
vi.mock('../../contexts/api-client-context', () => ({ useApi: () => api }))

const { useRunRecord } = await import('../use-run-record')

/** The streams the hook opened, in order. */
let streams: { url: string; aborted: boolean; write(text: string): void; end(): void }[]

beforeEach(() => {
  vi.useFakeTimers()
  streams = []
  api.getRunPage.mockReset()
  api.getRunPage.mockImplementation(async (_wf: string, id: string) => opened(id))
  api.getRunPageState.mockReset()
  api.getRunPageState.mockImplementation(async () => ({ record: STARTED, steps: NONE }))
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

async function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const hook = renderHook(({ runId }) => useRunRecord('wf', runId), {
    initialProps: { runId: 'run-a' },
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await settle()
  await settle()
  return { ...hook, client }
}

const PAGE = ['run-page', 'wf', 'run-a']
const NONE = { data: [], coalescedInto: {} }
const STARTED = {
  status: 'running',
  output: null,
  error: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
}
/** What the page opens on. */
const opened = (id: string, run = {}, steps: object = NONE) => ({
  run: { id, isCall: false, ...STARTED, ...run },
  steps,
  graph: { ir: null, nodes: { nodes: [], custom: [] } },
})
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
    const { result } = await open()
    expect(streams[0]!.url).toContain('/runs/run-a/live')
    await send('steps', steps('running'))
    await send('record', record('waiting'))
    expect(result.current).toMatchObject({
      stream: 'data',
      page: { run: { id: 'run-a', status: 'waiting' }, steps: steps('running') },
    })
    for (let i = 0; i < 12; i++) {
      await settle(10_000)
      streams[0]!.write(': beat\n\n')
    }
    expect(api.getRunPage).toHaveBeenCalledTimes(1)
    expect(api.getRunPageState).not.toHaveBeenCalled()
  })

  it('polls only what moves once it ends, never the whole page again', async () => {
    const { result } = await open()
    await send('record', record('running'))
    streams[0]!.end()
    await settle()
    expect(result.current.stream).toBe('off')
    await settle(RUN_POLL_MS)
    expect(api.getRunPageState).toHaveBeenCalledTimes(1)
    expect(api.getRunPage).toHaveBeenCalledTimes(1)
    expect(result.current.page!.graph).toEqual({ ir: null, nodes: { nodes: [], custom: [] } })
  })

  it.each(['record', 'steps'])(
    'says the run could not be read until its %s moves',
    async (what) => {
      const { result } = await open()
      expect(result.current.readFailed).toBe(false)
      await send('error', { message: 'The run can’t be read right now.' })
      streams[0]!.end()
      // A poll that finds nothing moved leaves it said.
      await settle(RUN_POLL_MS)
      expect(result.current).toMatchObject({ readFailed: true, page: { run: STARTED } })
      api.getRunPageState.mockImplementation(async () =>
        what === 'steps'
          ? { record: STARTED, steps: steps('complete') }
          : { record: { ...STARTED, updatedAt: '2026-12-01T00:01:00.000Z' }, steps: NONE },
      )
      await settle(RUN_POLL_MS)
      await settle(10)
      expect(result.current.readFailed).toBe(false)
    },
  )

  it('drops a read that was under way when newer data came', async () => {
    const { result, client } = await open()
    let answer!: (state: unknown) => void
    api.getRunPageState.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    void client.invalidateQueries({ queryKey: PAGE }).catch(() => {})
    await settle()
    await send('record', record('paused'))
    answer({ record: STARTED, steps: NONE })
    await settle()
    expect(result.current.page!.run.status).toBe('paused')
  })

  it('holds the end of the run until its last steps are in, then reads nothing more', async () => {
    const { result } = await open()
    await send('steps', steps('running'))
    await send('record', record('complete'))
    expect(result.current.page!.run.status).toBe('running')
    await send('steps', steps('complete'))
    await send('done')
    expect(result.current.page!.run.status).toBe('complete')
    expect(result.current.page!.steps).toEqual({ ...steps('complete'), settled: true })
    await settle(60_000)
    expect(api.getRunPage).toHaveBeenCalledTimes(1)
    expect(api.getRunPageState).not.toHaveBeenCalled()
    expect(streams).toHaveLength(1)
  })

  it('shows the end even when the stream closes before it says done', async () => {
    const { result } = await open()
    await send('record', record('errored'))
    streams[0]!.end()
    await settle()
    await settle()
    expect(result.current.page!.run.status).toBe('errored')
  })

  it('does not start an ended run again', async () => {
    const { result, client } = await open()
    await send('record', record('running'))
    const write = streams[0]!
    act(
      () =>
        void client.setQueryData<HeldRunPage>(
          PAGE,
          (held) => held && { ...held, run: { ...held.run, ...record('terminated') } },
        ),
    )
    write.write(`event: record\ndata: ${JSON.stringify(record('running'))}\n\n`)
    await settle()
    expect(result.current.page!.run.status).toBe('terminated')
  })

  it('keeps the steps shown when a later read of them failed', async () => {
    const { result } = await open()
    await send('steps', steps('running'))
    await send('steps', { ...steps(), notice: 'cannot', unavailable: true })
    expect(result.current.page!.steps).toEqual({ ...steps('running'), unavailable: true })
  })

  it('reads the run when the stream is over without having sent its end', async () => {
    await open()
    await send('record', record('running'))
    await send('done')
    expect(api.getRunPageState).toHaveBeenCalledTimes(1)
  })

  it.each(['record', 'steps'])('reads what is too long to send (%s)', async (what) => {
    const { result } = await open()
    await send('reload', { what })
    expect(result.current.stream).toBe('data')
    expect(api.getRunPageState).toHaveBeenCalledTimes(1)
    expect(api.getRunPage).toHaveBeenCalledTimes(1)
  })

  it('reads again what it was told to read when what it sent next cut that read short', async () => {
    const { result } = await open()
    const answers: ((state: unknown) => void)[] = []
    api.getRunPageState.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    await send('reload', { what: 'steps' })
    // The record moves while the steps are being read: one entry holds both.
    await send('record', record('waiting'))
    expect(answers).toHaveLength(2)
    answers[1]!({ record: record('waiting'), steps: steps('complete') })
    await settle()
    await settle()
    expect(result.current.page).toMatchObject({
      run: { status: 'waiting' },
      steps: steps('complete'),
    })
    expect(answers).toHaveLength(2)
  })

  it('leaves the last steps to be read when they were too long to send', async () => {
    const { result } = await open()
    await send('steps', steps('running'))
    await send('reload', { what: 'steps' })
    await send('record', record('complete'))
    await send('done')
    expect(result.current.page!.run.status).toBe('complete')
    expect(result.current.page!.steps).not.toHaveProperty('settled')
  })

  it('drops an end it was sent once the run is said to go on', async () => {
    const { result } = await open()
    await send('record', record('terminated'))
    await send('record', record('running'))
    streams[0]!.end()
    await settle()
    await settle()
    expect(result.current.page!.run.status).toBe('running')
  })

  it('lets a read it was told of finish before starting the next', async () => {
    await open()
    const answers: ((state: unknown) => void)[] = []
    api.getRunPageState.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    for (let i = 0; i < 4; i++) await send('reload', { what: i % 2 ? 'steps' : 'record' })
    expect(answers).toHaveLength(1)
    answers[0]!({ record: STARTED, steps: NONE })
    await settle()
    await settle()
    expect(answers).toHaveLength(2)
    answers[1]!({ record: STARTED, steps: NONE })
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
    if (failing) api.getRunPageState.mockRejectedValue(new Error('down'))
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
    expect(client.getQueryData(PAGE)).toMatchObject({ run: { status: 'running' } })
  })
})

describe('a run page without a stream', () => {
  it('reads a call again until it is answered, and opens no stream for it', async () => {
    api.getRunPage.mockImplementation(async () => ({
      run: { id: 'run-a', isCall: true, ...STARTED },
    }))
    await open()
    expect(streams).toEqual([])
    await settle(RUN_POLL_MS)
    expect(api.getRunPage).toHaveBeenCalledTimes(2)
    expect(api.getRunPageState).not.toHaveBeenCalled()
  })

  it('does not poll a run that has ended', async () => {
    api.getRunPage.mockImplementation(async () => opened('run-a', { status: 'complete' }))
    await open()
    await settle(60_000)
    expect(streams).toEqual([])
    expect(api.getRunPage).toHaveBeenCalledTimes(1)
    expect(api.getRunPageState).not.toHaveBeenCalled()
  })

  it.each([{ behind: true }, { unavailable: true }])(
    'asks again for an ended run’s steps while they are not its last (%o), for a while',
    async (flag) => {
      const ended = { ...STARTED, status: 'complete', updatedAt: new Date().toISOString() }
      api.getRunPage.mockImplementation(async () => opened('run-a', ended, { ...NONE, ...flag }))
      api.getRunPageState.mockImplementation(async () => ({
        record: ended,
        steps: { ...NONE, ...flag },
      }))
      await open()
      await settle(UNSETTLED_POLL_MS * 2)
      expect(api.getRunPageState).toHaveBeenCalledTimes(2)
      await settle(UNSETTLED_FOR_MS)
      const { length } = api.getRunPageState.mock.calls
      await settle(UNSETTLED_FOR_MS)
      expect(api.getRunPageState).toHaveBeenCalledTimes(length)
      expect(api.getRunPage).toHaveBeenCalledTimes(1)
    },
  )
})
