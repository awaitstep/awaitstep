import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunStateWithSteps } from '@awaitstep/db'
import { ACCESS_CHECK_MS } from '../lib/stream-guard.js'
import {
  ACCESS_LOST,
  IDLE_NUDGE_EVERY,
  LAST_WORD_MS,
  NUDGE_LIMIT_MS,
  READ_FAILED,
  STREAM_BEAT_MS,
  STREAM_MAX_MS,
  STREAM_TICK_MS,
  streamRun,
} from '../lib/run-stream.js'
import { storedRead, storedStep } from './fixtures/stored-run.js'

type Current = RunStateWithSteps | null | Error

/** A stream over a scripted stored run: `current` is what the next read answers. */
function harness(
  options: {
    first?: Current
    mayRead?: () => Promise<boolean>
    /** Waited on as each event is sent: a viewer who is slow to take it. */
    taken?: (event: string) => Promise<void> | undefined
    /** Gives the stream a nudge; what it returns is what the nudge does. */
    nudge?: () => Promise<void>
  } = {},
) {
  const sent: [string, unknown][] = []
  const viewer = new AbortController()
  const run = {
    current: (options.first === undefined ? storedRead('running') : options.first) as Current,
    reads: 0,
    readAt: [] as number[],
    seen: [] as ({ generation: number; rev: number } | undefined)[],
    nudges: 0,
    nudgeAt: [] as number[],
    calls: [] as string[],
  }
  const started = Date.now()
  const nudge = options.nudge
  const finished = streamRun({
    read: async (seen) => {
      run.reads++
      run.readAt.push(Date.now() - started)
      run.seen.push(seen)
      run.calls.push('read')
      if (run.current instanceof Error) throw run.current
      return run.current
    },
    ...(nudge && {
      nudge: () => {
        run.nudges++
        run.nudgeAt.push(Date.now() - started)
        run.calls.push('nudge')
        return nudge()
      },
    }),
    mayRead: options.mayRead ?? (async () => true),
    send: async (event, data) => {
      sent.push([event, data])
      await options.taken?.(event)
    },
    signal: viewer.signal,
  })
  return { sent, viewer, run, finished, events: () => sent.map(([event]) => event) }
}

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('streamRun', () => {
  it('reads every tick, sends only what moved, and closes with done once terminal', async () => {
    const s = harness()
    await advance(0)
    expect(s.sent).toEqual([['run', { status: 'running' }]])

    s.run.current = storedRead('running', [storedStep('a', 'running')], 2)
    await advance(STREAM_TICK_MS)
    await advance(STREAM_TICK_MS)
    expect(s.run.reads).toBe(3)
    expect(s.events()).toEqual(['run', 'step'])

    s.run.current = storedRead('complete', [storedStep('a', 'complete')], 3)
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'step', 'run', 'step', 'done'])
  })

  it('ends with timeout at the cap', async () => {
    const s = harness()
    await advance(STREAM_MAX_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'timeout'])
  })

  it('says done when the run is gone', async () => {
    const s = harness({ first: null })
    await s.finished
    expect(s.events()).toEqual(['done'])
  })

  it('says done for a run deleted while it is watched', async () => {
    const s = harness()
    await advance(STREAM_TICK_MS)
    s.run.current = null
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'done'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends for a viewer who may no longer read the run', async () => {
    let allowed = true
    const s = harness({ mayRead: async () => allowed })
    await advance(0)
    allowed = false
    await advance(ACCESS_CHECK_MS)
    await s.finished
    expect(s.sent.at(-1)).toEqual(['ended', { message: ACCESS_LOST }])
  })

  it('says nothing of the run after losing access, however many events one read gave', async () => {
    let allowed = true
    let take!: () => void
    const s = harness({
      first: storedRead('running', [storedStep('a'), storedStep('b')]),
      mayRead: async () => allowed,
      taken: (event) => (event === 'run' ? new Promise((resolve) => (take = resolve)) : undefined),
    })
    await advance(0)
    allowed = false
    await advance(ACCESS_CHECK_MS)
    take()
    await advance(LAST_WORD_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'ended'])
  })

  it('says one last word, though access is lost while it is taken', async () => {
    let allowed = true
    const s = harness({
      mayRead: async () => allowed,
      taken: (event) => (event === 'error' ? new Promise(() => {}) : undefined),
    })
    await advance(ACCESS_CHECK_MS - STREAM_TICK_MS)
    s.run.current = new Error('down')
    allowed = false
    await advance(STREAM_TICK_MS + LAST_WORD_MS)
    await s.finished
    expect(s.events().slice(1)).toEqual(['error'])
  })

  it('sends a failed read as an error and stops', async () => {
    const s = harness()
    await advance(0)
    s.run.current = new Error('database unreachable')
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.sent.at(-1)).toEqual(['error', { message: READ_FAILED }])
  })

  it('stops reading when the viewer leaves, without a last event', async () => {
    const s = harness()
    await advance(STREAM_TICK_MS)
    s.viewer.abort()
    await s.finished
    const reads = s.run.reads
    await advance(STREAM_TICK_MS * 5)
    expect(s.run.reads).toBe(reads)
    expect(s.events()).toEqual(['run'])
  })
})

describe('what a read gives back of the steps', () => {
  it('is asked for them from what the read before answered: nothing the first time', async () => {
    const s = harness({ first: storedRead('running', [storedStep('a')], 11) })
    await advance(STREAM_TICK_MS)
    s.run.current = storedRead('running', null, 11)
    await advance(STREAM_TICK_MS)
    s.run.current = storedRead('running', [storedStep('a', 'complete')], 12)
    await advance(STREAM_TICK_MS)
    await advance(STREAM_TICK_MS)
    expect(s.run.seen.map((at) => at?.rev)).toEqual([undefined, 11, 11, 11, 12])
    s.viewer.abort()
    await s.finished
  })

  it('sends no step events for steps nothing delivered since, though the run moved', async () => {
    const s = harness({ first: storedRead('running', [storedStep('a')], 1) })
    await advance(0)
    s.run.current = storedRead('paused', null, 1)
    await advance(STREAM_TICK_MS)
    expect(s.sent).toEqual([
      ['run', { status: 'running' }],
      ['step', expect.objectContaining({ name: 'a', status: 'running' })],
      ['run', { status: 'paused' }],
    ])
    s.viewer.abort()
    await s.finished
  })

  it('compares the steps it is given next with the last ones it was given, not with none', async () => {
    const s = harness({ first: storedRead('running', [storedStep('a')], 1) })
    await advance(0)
    s.run.current = storedRead('running', null, 1)
    await advance(STREAM_TICK_MS)
    s.run.current = storedRead('running', [storedStep('a'), storedStep('b', 'running', { stepIndex: 2 })], 2) // prettier-ignore
    await advance(STREAM_TICK_MS)
    const steps = s.sent.filter(([event]) => event === 'step').map(([, data]) => data)
    // `a` is sent once, with the first read: not again when the steps are re-sent unchanged.
    expect(steps).toEqual([
      expect.objectContaining({ name: 'a' }),
      expect.objectContaining({ name: 'b', index: 2 }),
    ])
    s.viewer.abort()
    await s.finished
  })

  it('ends with done on a read of an ended run whose steps were already sent', async () => {
    const s = harness({ first: storedRead('running', [storedStep('a')], 1) })
    await advance(0)
    s.run.current = storedRead('complete', null, 1)
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'step', 'run', 'done'])
  })
})

describe('asking the run’s tracker to deliver', () => {
  const settled = async () => {}

  it('is done before each read, and not waited for on the first', async () => {
    const s = harness({ nudge: () => new Promise(() => {}) })
    await advance(0)
    expect(s.run.calls).toEqual(['nudge', 'read'])
    await advance(STREAM_TICK_MS + NUDGE_LIMIT_MS)
    expect(s.run.calls).toEqual(['nudge', 'read', 'nudge', 'read'])
    s.viewer.abort()
    await s.finished
  })

  it('is waited for on a later read, so that read has what it delivered', async () => {
    const s = harness({ nudge: () => new Promise<void>((resolve) => setTimeout(resolve, 500)) })
    await advance(STREAM_TICK_MS)
    expect(s.run.calls).toEqual(['nudge', 'read', 'nudge'])
    await advance(500)
    expect(s.run.calls).toEqual(['nudge', 'read', 'nudge', 'read'])
    expect(s.run.readAt).toEqual([0, STREAM_TICK_MS + 500])
    s.viewer.abort()
    await s.finished
  })

  it('holds a read up for no longer than NUDGE_LIMIT_MS, when it never settles', async () => {
    const s = harness({ nudge: () => new Promise(() => {}) })
    await advance(0)
    await advance(STREAM_TICK_MS)
    expect(s.run.readAt).toEqual([0])
    await advance(NUDGE_LIMIT_MS - 1)
    expect(s.run.readAt).toEqual([0])
    await advance(1)
    expect(s.run.readAt).toEqual([0, STREAM_TICK_MS + NUDGE_LIMIT_MS])
    s.viewer.abort()
    await s.finished
  })

  it('does not hold a read up once it has settled', async () => {
    let settle!: () => void
    const s = harness({ nudge: () => new Promise<void>((resolve) => (settle = resolve)) })
    await advance(0)
    await advance(STREAM_TICK_MS)
    settle()
    await advance(0)
    expect(s.run.readAt).toEqual([0, STREAM_TICK_MS])
    s.viewer.abort()
    await s.finished
  })

  it('does not end the stream when it fails', async () => {
    const s = harness({ nudge: () => Promise.reject(new Error('tracker unreachable')) })
    await advance(STREAM_TICK_MS * 3)
    expect(s.run.reads).toBe(4)
    expect(s.events()).toEqual(['run'])
    s.run.current = storedRead('complete')
    await advance(STREAM_TICK_MS)
    await s.finished
    expect(s.events()).toEqual(['run', 'run', 'done'])
  })

  it.each(['paused', 'lost'])(
    'is made for a run that is %s only every IDLE_NUDGE_EVERY reads',
    async (status) => {
      const s = harness({ first: storedRead(status), nudge: settled })
      await advance(STREAM_TICK_MS * (2 * IDLE_NUDGE_EVERY))
      // The first read, then one in every IDLE_NUDGE_EVERY.
      expect(s.run.reads).toBe(2 * IDLE_NUDGE_EVERY + 1)
      expect(s.run.nudgeAt).toEqual([0, IDLE_NUDGE_EVERY, 2 * IDLE_NUDGE_EVERY].map((n) => n * STREAM_TICK_MS)) // prettier-ignore
      s.viewer.abort()
      await s.finished
    },
  )

  it.each(['queued', 'running', 'waiting'])(
    'is made before every read of a %s run',
    async (status) => {
      const s = harness({ first: storedRead(status), nudge: settled })
      await advance(STREAM_TICK_MS * 4)
      expect(s.run.nudges).toBe(s.run.reads)
      s.viewer.abort()
      await s.finished
    },
  )

  it('is made again as a run that was paused goes on', async () => {
    const s = harness({ first: storedRead('paused'), nudge: settled })
    await advance(STREAM_TICK_MS)
    s.run.current = storedRead('running')
    // The read that finds it going is not nudged (it was idle before); the next is.
    await advance(STREAM_TICK_MS * 2)
    expect(s.run.nudgeAt).toEqual([0, STREAM_TICK_MS * 3])
    s.viewer.abort()
    await s.finished
  })

  it('is not made once the stream is done', async () => {
    const s = harness({ nudge: settled })
    await advance(STREAM_TICK_MS)
    s.run.current = storedRead('complete')
    await advance(STREAM_TICK_MS)
    await s.finished
    const nudges = s.run.nudges
    await advance(STREAM_TICK_MS * 10)
    expect(s.run.nudges).toBe(nudges)
    expect(s.run.calls.at(-1)).toBe('read')
  })

  it('is not made for a run that is gone, after it', async () => {
    const s = harness({ nudge: settled })
    await advance(STREAM_TICK_MS)
    s.run.current = null
    await advance(STREAM_TICK_MS)
    await s.finished
    const nudges = s.run.nudges
    await advance(STREAM_TICK_MS * 10)
    expect(s.run.nudges).toBe(nudges)
  })

  it('is not made at all when there is nothing to ask', async () => {
    const s = harness()
    await advance(STREAM_TICK_MS * 2)
    expect(s.run.nudges).toBe(0)
    s.viewer.abort()
    await s.finished
  })
})

describe('a quiet stream', () => {
  it('is written to every STREAM_BEAT_MS, so a runtime notices the viewer has gone, and not after it ends', async () => {
    const viewer = new AbortController()
    const beat = vi.fn(async () => {})
    const finished = streamRun({
      mayRead: async () => true,
      read: async () => storedRead('running'),
      send: async () => {},
      beat,
      signal: viewer.signal,
    })
    await vi.advanceTimersByTimeAsync(STREAM_BEAT_MS * 2)
    expect(beat).toHaveBeenCalledTimes(2)
    viewer.abort()
    await finished
    await vi.advanceTimersByTimeAsync(STREAM_BEAT_MS * 2)
    expect(beat).toHaveBeenCalledTimes(2)
  })

  it('ends when it can no longer be written to', async () => {
    const s = streamRun({
      mayRead: async () => true,
      read: async () => storedRead('running'),
      send: async () => {},
      beat: () => Promise.reject(new Error('closed')),
      signal: new AbortController().signal,
    })
    await advance(STREAM_BEAT_MS)
    await s
    expect(vi.getTimerCount()).toBe(0)
  })
})
