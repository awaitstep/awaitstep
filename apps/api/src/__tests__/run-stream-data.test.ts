import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunStateWithSteps, RunStepShown } from '@awaitstep/db'
import {
  ACCESS_LOST,
  LAST_WORD_MS,
  READ_FAILED,
  READ_LIMIT_MS,
  BEAT_LIMIT_MS,
  STREAM_BEAT_MS,
  STREAM_MAX_MS,
  STREAM_TICK_MS,
  streamRun,
} from '../lib/run-stream.js'
import { MAX_SENT_CHARS, runDataSender } from '../lib/run-stream-data.js'
import { runRecordView, runStepsView } from '../lib/run-view.js'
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
import { storedRead, storedStep } from './fixtures/stored-run.js'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)

/** A stored run as a read answers it: each step given as the parts of it that differ. */
function read(
  status: string,
  steps: Partial<RunStepShown>[] | null = [],
  record: Partial<RunStateWithSteps['record']> = {},
): RunStateWithSteps {
  return storedRead(
    status,
    steps && steps.map((step, i) => storedStep('a', 'running', { stepIndex: i + 1, ...step })),
    1,
    record,
  )
}

const stepsOf = (stored: RunStateWithSteps) => runStepsView({ data: stored.steps ?? [] })
const recordOf = (stored: RunStateWithSteps) => runRecordView(stored.record)

function harness(
  first: RunStateWithSteps | null = read('running'),
  stuck: (event: string) => boolean = () => false,
) {
  const run = {
    current: first as RunStateWithSteps | null | Error | Promise<never>,
    reads: 0,
    allowed: true as boolean | Error | Promise<never>,
    checks: 0,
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
    data: true,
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
      ['steps', stepsOf(read('running'))],
      ['record', recordOf(read('running'))],
    ])
    s.run.current = read('running', [{ status: 'complete' }])
    await advance(STREAM_TICK_MS)
    await advance(STREAM_TICK_MS)
    expect(s.events()).toEqual(['steps', 'record', 'steps'])
    s.viewer.abort()
    await s.finished
  })

  it.each([
    ['a try’s error', { error: JSON.stringify({ name: 'E', message: 'x' }) }],
    ['a try', { attemptCount: 2 }],
  ])('sends %s though no status moved', async (_name, change) => {
    const s = harness(read('running', [{}]))
    await advance(0)
    s.run.current = read('running', [change])
    await advance(STREAM_TICK_MS)
    expect(s.events()).toEqual(['steps', 'record', 'steps'])
    s.viewer.abort()
    await s.finished
  })

  it('sends nothing on a tick that found what it sent already', async () => {
    const s = harness()
    await advance(STREAM_TICK_MS * 3)
    expect(s.events()).toEqual(['steps', 'record'])
    s.viewer.abort()
    await s.finished
  })

  it('sends no steps when nothing was delivered since, and still sends a record that moved', async () => {
    const s = harness(read('running', [{}]))
    await advance(0)
    s.run.current = read('paused', null)
    await advance(STREAM_TICK_MS)
    expect(s.sent).toEqual([
      ['steps', stepsOf(read('running', [{}]))],
      ['record', recordOf(read('running'))],
      ['record', recordOf(read('paused'))],
    ])
    s.viewer.abort()
    await s.finished
  })

  it('ends with the steps, the record, then done', async () => {
    const s = harness(read('complete', [{ status: 'complete' }]))
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'done'])
  })

  it('says only done for a run that is gone', async () => {
    const s = harness(null)
    await s.finished
    expect(s.events()).toEqual(['done'])
  })

  it.each([
    ['record', (long: string) => read('running', [], { output: long })],
    ['steps', (long: string) => read('running', [{ error: long }])],
  ])('says to read the %s when too long to send, once per change', async (what, tooLong) => {
    const s = harness(tooLong('x'.repeat(MAX_SENT_CHARS)))
    await advance(STREAM_TICK_MS * 3)
    expect(s.sent.filter(([event]) => event === 'reload')).toEqual([['reload', { what }]])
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

describe('runDataSender', () => {
  const sender = () => {
    const sent: [string, unknown][] = []
    const send = runDataSender({
      allow: async () => true,
      send: async (event, data) => void sent.push([event, data]),
    })
    return { sent, send }
  }
  const record = recordOf(read('running'))
  const steps = stepsOf(read('running', [{}]))

  it('sends the steps, then the record, each only when it differs from the last it sent', async () => {
    const { sent, send } = sender()
    expect(await send({ record, steps })).toBe(true)
    expect(await send({ record, steps })).toBe(false)
    expect(await send({ record: { ...record, status: 'paused' }, steps })).toBe(true)
    expect(sent.map(([event]) => event)).toEqual(['steps', 'record', 'record'])
  })

  it('does not send steps that are null, and keeps what it last sent of them', async () => {
    const { sent, send } = sender()
    await send({ record, steps })
    expect(await send({ record, steps: null })).toBe(false)
    expect(await send({ record, steps })).toBe(false)
    expect(sent.map(([event]) => event)).toEqual(['steps', 'record'])
  })

  it('sends nothing to a viewer who may no longer have it', async () => {
    const sent: string[] = []
    const send = runDataSender({ allow: async () => false, send: async (e) => void sent.push(e) })
    expect(await send({ record, steps })).toBe(false)
    expect(sent).toEqual([])
  })
})

describe('a read that takes too long', () => {
  it('ends the stream so the page can ask for itself, and what it answers later is not sent', async () => {
    const s = harness()
    await advance(0)
    let answer!: (read: RunStateWithSteps) => void
    s.run.current = new Promise<never>((resolve) => (answer = resolve as unknown as typeof answer))
    await advance(STREAM_TICK_MS + READ_LIMIT_MS)
    await s.finished
    expect(s.events()).toEqual(['steps', 'record', 'error'])
    expect(s.errors).toMatchObject([{ name: 'ReadTooSlow' }])
    answer(read('complete', [{ status: 'complete' }]))
    await advance(60_000)
    expect(s.events()).toEqual(['steps', 'record', 'error'])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('a viewer who stops reading', () => {
  it.each(['timeout', 'done', 'error'])(
    'holds nothing open by not taking the last %s',
    async (last) => {
      const s = harness(read('running'), (event) => event === last)
      await advance(0)
      if (last === 'done') s.run.current = read('complete')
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
      read: async () => read('running'),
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
  it('has the run read no more', async () => {
    const s = harness()
    await advance(0)
    s.viewer.abort()
    await s.finished
    await advance(STREAM_TICK_MS * 5)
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
        s.run.current = read('running', [{ attemptCount: ++tries }])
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
      s.run.current = read('running', [{ attemptCount: i }])
      await advance(STREAM_TICK_MS)
    }
    expect(s.run.checks).toBeLessThanOrEqual(Math.ceil(60_000 / ACCESS_FRESH_MS) + 3)
    s.viewer.abort()
    await s.finished
  })

  it('holds nothing open by not reading the last word', async () => {
    const s = harness(read('running'), (event) => event === 'ended')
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
