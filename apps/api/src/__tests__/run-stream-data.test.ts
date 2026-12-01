import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowRunDetail } from '@awaitstep/codegen'
import {
  ACCESS_LOST,
  BEHIND_RETRIES,
  LAST_WORD_MS,
  READ_FAILED,
  READ_LIMIT_MS,
  BEAT_LIMIT_MS,
  STREAM_BEAT_MS,
  STREAM_MAX_MS,
  STREAM_TICK_MS,
  streamRun,
} from '../lib/run-stream.js'
import { WATCH_MIN_GAP_MS, WATCH_SAFETY_MS } from '../lib/run-watch.js'
import { MAX_SENT_CHARS } from '../lib/run-stream-data.js'
import type { RunView } from '../lib/run-view.js'
import {
  ACCESS_CHECK_MS,
  ACCESS_FRESH_MS,
  ACCESS_TIMEOUT_MS,
  streamGuard,
} from '../lib/stream-guard.js'
import {
  STREAM_PLACE_MS,
  STREAMS_PER_ORG,
  STREAMS_PER_USER,
  streamPlaces,
} from '../lib/stream-places.js'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)

type Step = Partial<WorkflowRunDetail['steps'][number]>

function detail(status: string, steps: Step[] = [], over: Partial<WorkflowRunDetail> = {}) {
  return {
    instanceId: 'inst-1',
    status,
    steps: steps.map((step, i) => ({
      name: 'a',
      kind: 'do',
      index: i + 1,
      status: 'running',
      attemptCount: 1,
      ...step,
    })),
    ...over,
  } as WorkflowRunDetail
}

function view(read: WorkflowRunDetail | null): RunView {
  return {
    record: { status: read?.status ?? 'gone', output: null, error: null, updatedAt: 't' },
    steps: {
      data: (read?.steps ?? []).map((step, i) => ({
        id: `s${i}`,
        status: step.status,
        attemptCount: step.attemptCount,
        error: step.error ? JSON.stringify(step.error) : null,
      })) as RunView['steps']['data'],
      coalescedInto: {},
    },
  }
}

function harness(
  first: WorkflowRunDetail | null = detail('running'),
  stuck: (event: string) => boolean = () => false,
) {
  const run = {
    current: first as WorkflowRunDetail | null | Error | Promise<never>,
    reads: 0,
    views: 0,
    allowed: true as boolean | Error | Promise<never>,
    checks: 0,
    view: view as (read: WorkflowRunDetail | null) => RunView,
  }
  const sent: [string, unknown][] = []
  const errors: unknown[] = []
  const viewer = new AbortController()
  const finished = streamRun({
    read: async () => {
      run.reads++
      if (run.current instanceof Error) throw run.current
      return run.current
    },
    data: {
      view: async (read) => {
        run.views++
        return run.view(read)
      },
    },
    mayRead: async () => {
      run.checks++
      if (run.allowed instanceof Error) throw run.allowed
      return run.allowed
    },
    send: (event, data) => {
      sent.push([event, data])
      return stuck(event) ? new Promise(() => {}) : Promise.resolve()
    },
    signal: viewer.signal,
    onError: (error) => errors.push(error),
  })
  return { run, sent, errors, viewer, finished, events: () => sent.map(([event]) => event) }
}

describe('a run stream with data', () => {
  it('sends the steps and the record, and afterwards only the part that changed', async () => {
    const s = harness()
    await advance(0)
    expect(s.sent).toEqual([
      ['steps', view(detail('running')).steps],
      ['record', view(detail('running')).record],
    ])
    s.run.current = detail('running', [{ status: 'complete' }])
    await advance(STREAM_TICK_MS)
    await advance(STREAM_TICK_MS)
    expect(s.events()).toEqual(['steps', 'record', 'steps'])
    s.viewer.abort()
    await s.finished
  })

  it.each([
    ['a try’s error', { error: { name: 'E', message: 'x' } }],
    ['a try', { attemptCount: 2 }],
  ])('sends %s though no status moved', async (_name, change) => {
    const s = harness(detail('running', [{}]))
    await advance(0)
    s.run.current = detail('running', [change])
    await advance(STREAM_TICK_MS)
    expect(s.events()).toEqual(['steps', 'record', 'steps'])
    s.viewer.abort()
    await s.finished
  })

  it('builds no view for a step’s output, which it does not send', async () => {
    const s = harness(detail('running', [{ output: 1 }]))
    await advance(0)
    s.run.current = detail('running', [{ output: 2 }])
    await advance(STREAM_TICK_MS)
    expect(s.run.views).toBe(1)
    s.viewer.abort()
    await s.finished
  })

  it('builds no view on a quiet tick, and one at the safety interval, which finds another writer’s change', async () => {
    const s = harness()
    await advance(WATCH_SAFETY_MS - STREAM_TICK_MS)
    expect(s.run.views).toBe(1)
    s.run.view = (read) => ({ ...view(read), record: { ...view(read).record, status: 'paused' } })
    await advance(STREAM_TICK_MS * 2)
    expect(s.run.views).toBe(2)
    expect(s.sent.at(-1)).toEqual(['record', expect.objectContaining({ status: 'paused' })])
    s.viewer.abort()
    await s.finished
  })

  it('ends with the steps, the record, then done', async () => {
    const s = harness(detail('complete', [{ status: 'complete' }]))
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'done'])
  })

  it('reads an ended run whose steps are behind again before it says done', async () => {
    const s = harness(detail('complete', [{}], { stepsBehind: true }))
    await advance(0)
    expect(s.events()).not.toContain('done')
    s.run.current = detail('complete', [{ status: 'complete' }])
    await advance(WATCH_MIN_GAP_MS)
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'steps', 'done'])
  })

  it('gives up on steps that stay behind', async () => {
    const s = harness(detail('complete', [{}], { stepsBehind: true }))
    await advance(WATCH_MIN_GAP_MS * (BEHIND_RETRIES + 1))
    await s.finished
    expect(s.run.reads).toBe(1 + BEHIND_RETRIES)
    expect(s.events().at(-1)).toBe('done')
  })

  it('sends what is left of a run its provider no longer has', async () => {
    const s = harness(null)
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'done'])
  })

  it('says to read a part too long to send, once per change', async () => {
    const s = harness()
    s.run.view = (read) => ({
      ...view(read),
      record: { ...view(read).record, output: 'x'.repeat(MAX_SENT_CHARS) },
    })
    await advance(STREAM_TICK_MS * 3)
    expect(s.sent.slice(1)).toEqual([['reload', { what: 'record' }]])
    s.viewer.abort()
    await s.finished
  })

  it('tells the viewer nothing of why a read failed', async () => {
    const s = harness()
    await advance(0)
    const failure = new Error('insert into x values (sk-secret)')
    s.run.current = failure
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.sent.at(-1)).toEqual(['error', { message: READ_FAILED }])
    expect(s.errors).toEqual([failure])
    expect(JSON.stringify(s.sent)).not.toContain('sk-secret')
  })
})

describe('a read that takes too long', () => {
  it('ends the stream so the page can ask for itself, and what it answers later is not sent', async () => {
    const s = harness()
    await advance(0)
    let answer!: (read: WorkflowRunDetail) => void
    s.run.current = new Promise<never>((resolve) => (answer = resolve as unknown as typeof answer))
    await advance(STREAM_TICK_MS + READ_LIMIT_MS)
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'error'])
    expect(s.errors).toMatchObject([{ name: 'ReadTooSlow' }])
    answer(detail('complete', [{ status: 'complete' }]))
    await advance(60_000)
    expect(s.events()).toEqual(['steps', 'record', 'error'])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('a viewer who stops reading', () => {
  it.each(['timeout', 'done', 'error'])(
    'holds nothing open by not taking the last %s',
    async (last) => {
      const s = harness(detail('running'), (event) => event === last)
      await advance(0)
      if (last === 'done') s.run.current = detail('complete')
      if (last === 'error') s.run.current = new Error('down')
      await advance((last === 'timeout' ? STREAM_MAX_MS : STREAM_TICK_MS) + LAST_WORD_MS)
      await s.finished
      expect(s.events().at(-1)).toBe(last)
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('gathers one beat, and ends before its place is free for another', async () => {
    const beat = vi.fn(() => new Promise<never>(() => {}))
    const finished = streamRun({
      read: async () => detail('running'),
      mayRead: async () => true,
      send: async () => {},
      beat,
      signal: new AbortController().signal,
    })
    await advance(STREAM_BEAT_MS + BEAT_LIMIT_MS)
    await finished
    expect(beat).toHaveBeenCalledTimes(1)
    expect(STREAM_BEAT_MS + BEAT_LIMIT_MS).toBeLessThan(STREAM_PLACE_MS)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('a viewer who leaves', () => {
  it('has the run read no more, though its steps were behind', async () => {
    const s = harness(detail('complete', [{}], { stepsBehind: true }))
    await advance(0)
    s.viewer.abort()
    await s.finished
    await advance(WATCH_MIN_GAP_MS * 5)
    expect(s.run.reads).toBe(1)
    expect(s.events()).not.toContain('done')
  })
})

describe('a viewer who loses access', () => {
  const revoked = (s: ReturnType<typeof harness>) => {
    s.run.allowed = false
  }

  it.each([
    ['refuses', false as const, ['ended', { message: ACCESS_LOST }]],
    ['throws', new Error('db down'), ['error', { message: READ_FAILED }]],
  ])(
    'is sent nothing more once the check %s, on a run that keeps moving',
    async (_n, answer, said) => {
      const s = harness()
      await advance(0)
      s.run.allowed = answer
      let tries = 1
      const lostAt = Date.now()
      while (Date.now() - lostAt < ACCESS_FRESH_MS + STREAM_TICK_MS) {
        s.run.current = detail('running', [{ attemptCount: ++tries }])
        await advance(STREAM_TICK_MS)
      }
      await s.finished
      expect(s.sent.at(-1)).toEqual(said)
      const sentAfterFresh = s.events().filter((event) => event === 'steps').length
      expect(sentAfterFresh).toBeLessThanOrEqual(1 + ACCESS_FRESH_MS / STREAM_TICK_MS)
    },
  )

  it('is sent away from a quiet run by the clock', async () => {
    const s = harness()
    await advance(0)
    revoked(s)
    await advance(ACCESS_CHECK_MS)
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'ended'])
  })

  it('is sent away while a read never answers', async () => {
    const s = harness()
    await advance(0)
    s.run.current = new Promise<never>(() => {})
    revoked(s)
    await advance(ACCESS_CHECK_MS)
    await s.finished
    expect(s.events().at(-1)).toBe('ended')
  })

  it('is sent away when the check itself never answers', async () => {
    const s = harness()
    await advance(0)
    s.run.allowed = new Promise<never>(() => {})
    await advance(ACCESS_CHECK_MS + ACCESS_TIMEOUT_MS)
    await s.finished
    expect(s.sent.at(-1)).toEqual(['error', { message: READ_FAILED }])
    expect(s.errors).toMatchObject([{ name: 'CheckTooSlow' }])
  })

  it('is asked about no more often than a check stays fresh', async () => {
    const s = harness()
    for (let i = 1; i <= 30; i++) {
      s.run.current = detail('running', [{ attemptCount: i }])
      await advance(STREAM_TICK_MS)
    }
    expect(s.run.checks).toBeLessThanOrEqual(Math.ceil(60_000 / ACCESS_FRESH_MS) + 3)
    s.viewer.abort()
    await s.finished
  })

  it('holds nothing open by not reading the last word', async () => {
    const s = harness(detail('running'), (event) => event === 'ended')
    await advance(0)
    revoked(s)
    await advance(ACCESS_CHECK_MS + LAST_WORD_MS)
    await s.finished
    const { checks } = s.run
    await advance(ACCESS_CHECK_MS * 4)
    expect(s.run.checks).toBe(checks)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is judged by when the check was asked for, not when it answered', async () => {
    let answer!: (allowed: boolean) => void
    const guard = streamGuard(() => new Promise((resolve) => (answer = resolve)))
    vi.setSystemTime(Date.now() + ACCESS_FRESH_MS)
    const first = guard.allow()
    await advance(ACCESS_TIMEOUT_MS - 1)
    answer(true)
    expect(await first).toBe(true)
    await advance(ACCESS_FRESH_MS - ACCESS_TIMEOUT_MS + 1)
    const second = guard.allow()
    await advance(ACCESS_TIMEOUT_MS)
    expect(await second).toBe(false)
    guard.stop()
  })

  it('leaves no clock running after the viewer goes', async () => {
    const s = harness()
    await advance(0)
    s.viewer.abort()
    await s.finished
    expect(s.events()).not.toContain('ended')
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('streamPlaces', () => {
  it('holds one person, and one organization, to their own number', () => {
    const places = streamPlaces()
    const first = Array.from({ length: STREAMS_PER_USER }, () => places.take('u', 'o'))
    expect(places.take('u', 'o')).toBeNull()
    first[0]!.giveBack()
    expect(places.take('u', 'o')).not.toBeNull()

    for (let i = STREAMS_PER_USER; i < STREAMS_PER_ORG; i++) places.take(`u${i}`, 'o')
    expect(places.take('another', 'o')).toBeNull()
    expect(places.take('another', 'o2')).not.toBeNull()
  })

  it('frees a place whose stream stopped renewing it', async () => {
    const places = streamPlaces()
    const held = Array.from({ length: STREAMS_PER_USER }, () => places.take('u', 'o')!)
    await advance(STREAM_PLACE_MS - 1)
    held[0]!.renew()
    await advance(1)
    for (let i = 1; i < STREAMS_PER_USER; i++) expect(places.take('u', 'o')).not.toBeNull()
    expect(places.take('u', 'o')).toBeNull()
    // One whose place has gone to another is not squeezed back in.
    expect(held[1]!.renew()).toBe(false)
    expect(held[0]!.renew()).toBe(true)
  })
})
